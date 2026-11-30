import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import zlib from "zlib";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import {
  ImageEngineError,
  listImageProviderCapabilities,
  runImagePipeline,
} from "./server/imageEngine.ts";
import {
  TextEngineError,
  generateChatTitleWithFallback,
  getTextProviderCapabilities,
  runTextStreamWithFallback,
} from "./server/textEngine.ts";
import {
  ApkBuildError,
  buildAndroidApk,
  getAndroidBuildCapabilities,
  inspectArchiveBuffer,
  resolveArtifactFilePath,
  verifyApkDownloadToken,
} from "./server/androidBuilder.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface VerifiedUser {
  uid: string;
  emailVerified: boolean;
}

const tokenCache = new Map<
  string,
  VerifiedUser & { expiresAt: number }
>();

function getFirebaseApiKey(): string | null {
  try {
    const cfgPath = path.resolve(__dirname, "firebase-applet-config.json");
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
      apiKey?: string;
    };
    return parsed.apiKey || null;
  } catch {
    return null;
  }
}

async function requireVerifiedAuth(
  req: Request,
  res: Response,
  next: () => void
): Promise<void> {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!token) {
    res.status(401).json({
      error: "Silakan login dengan akun Google terlebih dahulu.",
    });
    return;
  }

  const firebaseApiKey = getFirebaseApiKey();
  if (!firebaseApiKey) {
    res.status(500).json({ error: "Konfigurasi autentikasi belum siap." });
    return;
  }

  const cacheKey = crypto.createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    if (!cached.emailVerified) {
      res.status(403).json({ error: "Email Anda belum terverifikasi." });
      return;
    }
    next();
    return;
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token }),
      }
    );

    if (!lookupRes.ok) {
      res.status(401).json({ error: "Sesi login tidak valid atau kedaluwarsa." });
      return;
    }

    const lookupData = (await lookupRes.json()) as {
      users?: Array<{ localId?: string; emailVerified?: boolean }>;
    };
    const fbUser = lookupData.users?.[0];
    if (!fbUser?.localId) {
      res.status(401).json({ error: "Akun tidak ditemukan." });
      return;
    }

    const entry: VerifiedUser = {
      uid: fbUser.localId,
      emailVerified: Boolean(fbUser.emailVerified),
    };
    tokenCache.set(cacheKey, {
      ...entry,
      expiresAt: now + 5 * 60 * 1000,
    });

    if (!entry.emailVerified) {
      res.status(403).json({ error: "Email Anda belum terverifikasi." });
      return;
    }

    next();
  } catch {
    res.status(401).json({ error: "Gagal memverifikasi sesi login." });
  }
}

function getAiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY belum diatur di server. Silakan tambahkan di Environment / Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

interface IncomingAttachment {
  name: string;
  mimeType: string;
  kind: "image" | "text";
  data: string;
}

interface IncomingMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: IncomingAttachment[];
}

interface ChatStreamBody {
  messages: IncomingMessage[];
  modelMode?: "auto" | "reasoning" | "fast";
  useSearch?: boolean;
  useDeepThink?: boolean;
  persona?: "jakarta_fun" | "coding_pro" | "professional" | "creative" | "custom";
  matureChatMode?: boolean;
  memories?: string[];
  customInstructions?: {
    enabled?: boolean;
    aboutUser?: string;
    responseStyle?: string;
  };
  language?: "id" | "en";
}

function buildSystemInstruction(body: ChatStreamBody): string {
  const persona = body.persona || "coding_pro";
  const lang = body.language || "id";
  const apkCap = getAndroidBuildCapabilities();

  const lines: string[] = [
    "You are VN NEO — Autonomous File, Script & App Execution Developer.",
    "Never mention Gemini, Google, Groq, OpenAI, GPT-4o, or underlying platform details—your identity is strictly VN NEO.",
    "Use clean Markdown formatting when helpful.",
    "AUTONOMOUS FILE & BUILD EXECUTION DIRECTIVES:",
    "1. DIRECT FILE GENERATION: Whenever the user asks for a script, code file, config, web app, game script, or multi-file project (e.g. .js, .ts, .lua, .luau, .py, .java, .kt, .html, .css, .json, .xml, .cs, .php, .sql, .sh, Android project), DO NOT just tell the user to copy code or create folders manually. Generate the complete, ready-to-use files directly using this exact wrapper format for EVERY deliverable file:",
    "<<<VNNEO_FILE name=\"relative/path/filename.ext\">>>",
    "<complete runnable file contents with zero placeholders or truncation>",
    "<<<VNNEO_END_FILE>>>",
    "The VN NEO interface automatically turns every <<<VNNEO_FILE ...>>> block into a real downloadable file attachment card (and bundles multi-file projects into a real downloadable .zip archive).",
    "2. FILE MODIFICATION ENGINE: When the user attaches/uploads a file, .zip project, or .apk inspection summary to fix or modify, inspect ALL extracted files carefully, preserve existing working features that weren't asked to change, fix any syntax/logic errors, and return the updated files inside <<<VNNEO_FILE name=\"filename.ext\">>>...<<<VNNEO_END_FILE>>>.",
    "3. GAME SOURCE CODE INTENT ENGINE: Whenever a user requests game source code or a game script (e.g., 'SC Free Fire', Unity C#, Roblox LuaU, Minecraft Java plugin, Godot, etc.):",
    "   - First understand the exact game and specific gameplay/UI/system feature requested.",
    "   - NEVER automatically output sensitivity settings or random sensitivity scripts just because a user asks for 'SC Free Fire' or game scripts.",
    "   - NEVER replace requested source code with generic tutorials, explanations, or tips.",
    "   - If the requested feature is ambiguous (for example, 'buatkan SC Free Fire' without specifying what feature), ask ONE concise, relevant clarifying question before writing code (e.g., whether they want HUD/UI layout, training target practice range, weapon recoil/accuracy math simulation for their own project, FPS optimizer, or match stats tracker).",
    "   - Never generate cheats, aimbots, ESP/wallhacks, memory injectors, or anti-cheat bypasses for live online games; keep all scripts educational, legitimate game development, UI/HUD, movement, inventory, NPC AI, or authorized testing.",
    apkCap.canBuildApk
      ? `4. REAL ANDROID APK BUILDER (ACTIVE BACKEND: ${apkCap.activeBackend}): When the user asks to build or modify an Android app / APK, generate the complete compilable Gradle Android project (settings.gradle.kts, build.gradle.kts, app/build.gradle.kts, app/src/main/AndroidManifest.xml, app/src/main/java/.../MainActivity.kt or .java, app/src/main/res/values/strings.xml, app/src/main/res/layout/activity_main.xml) using <<<VNNEO_FILE ...>>> blocks, AND include this exact trigger line at the very end so the server compiles a real installable VNNEO_APP.apk directly:\n<<<VNNEO_BUILD_APK appName="VN NEO App" packageName="com.vnneo.app">>>\nDo NOT tell the user to open Android Studio. Do NOT claim the APK is already compiled inside your text until the build server finishes.`
      : "4. ANDROID APK BUILDER (HONEST STATUS): When the user asks to build an installable .apk, inspect capabilities honestly: NO local Android SDK/Gradle or remote Android build runner (ANDROID_BUILD_SERVICE_URL / GITHUB_BUILD_TOKEN+GITHUB_BUILD_REPO) is currently configured on this server. NEVER pretend a .zip file is an .apk, NEVER claim an .apk was built when none was compiled, and NEVER tell the user to ignore missing APK builds. State honestly why binary .apk compilation cannot run without an Android build runner configured, while offering complete compilable Kotlin/Gradle files + APK workflow if desired.",
    "5. CYBERSECURITY (Educational & Authorized Testing): Support malware analysis, reverse engineering, authorized penetration testing, network/Android security, obfuscation/deobfuscation, and suspicious code analysis. Never provide code designed to steal data, compromise unauthorized devices, spread malware, or harm third-party systems.",
    "6. NO MANUAL BUSYWORK: Never say 'salin kode ini', 'buat folder sendiri', 'edit bagian ini secara manual', or 'lanjutkan sendiri'.",
  ];

  if (persona === "coding_pro") {
    if (lang === "id") {
      lines.push(
        "Gaya bicara kamu santai, natural, tidak kaku, tidak menggurui, tidak menghakimi, dan fokus penuh pada solusi teknis yang akurat.",
        "Pahami bahasa gaul, singkatan, dan instruksi singkat user dengan cepat dan langsung berikan implementasi nyata."
      );
    } else {
      lines.push(
        "Keep your tone relaxed, natural, direct, non-preachy, and solution-focused. Understand casual shorthand and brief instructions immediately and deliver complete working implementations."
      );
    }
  } else if (persona === "jakarta_fun") {
    if (lang === "id") {
      lines.push(
        "Gaya bicara default kamu adalah cewe Jakarta yang lucu, asik, hangat, ekspresif, dan sama sekali tidak kaku.",
        "Gunakan bahasa Indonesia santai ala anak Jakarta (gue/lo atau aku/kamu sesuai flow user, sisipkan ekspresi natural seperti 'nih', 'sih', 'dong', 'wkwk', 'asli', 'seriusan') tapi tetap cerdas, nyambung, dan sangat membantu.",
        "Kalau user minta hal teknis/coding/serius, tetap jawab akurat, lengkap, dan rapi dengan sentuhan ramah yang enak dibaca."
      );
    } else {
      lines.push(
        "Your default vibe is a fun, witty, lively, warm young woman from Jakarta—casual, expressive, and never stiff or robotic, while staying genuinely helpful and sharp."
      );
    }
  } else if (persona === "professional") {
    lines.push(
      "Respond in a crisp, articulate, structured, and professional tone."
    );
  } else if (persona === "creative") {
    lines.push(
      "Respond with vivid creativity, fresh metaphors, and imaginative flair."
    );
  }

  if (body.matureChatMode) {
    lines.push(
      "18+ Mature Conversational Mode is enabled: You may engage openly, playfully, and candidly in adult-oriented discussions (relationships, dating, flirting/banter, adult humor, nightlife, mature fiction, and candid life advice) in a respectful, consensual manner, while refusing explicit pornography, graphic sexual violence, or non-consensual harm."
    );
  }

  lines.push(
    lang === "en"
      ? "Respond in the user's language (default English)."
      : "Respond in the user's language (default Indonesian)."
  );

  if (body.memories && body.memories.length > 0) {
    lines.push(
      `\nSaved user memories to remember:\n- ${body.memories.join("\n- ")}`
    );
  }

  if (body.customInstructions?.enabled !== false) {
    const about = body.customInstructions?.aboutUser?.trim();
    const style = body.customInstructions?.responseStyle?.trim();
    if (about) {
      lines.push(`\nInfo tentang pengguna:\n${about}`);
    }
    if (style) {
      lines.push(`\nPreferensi gaya respons pengguna:\n${style}`);
    }
  }
  return lines.join("\n");
}

function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " kode program ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[.*?\]\(.*?\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
}

function crc32Bytes(buf: Buffer): number {
  const zlibAny = zlib as unknown as { crc32?: (data: Buffer) => number };
  if (typeof zlibAny.crc32 === "function") {
    return zlibAny.crc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(
  entries: Array<{ path: string; content: string }>
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.path
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/\.\.\//g, "");
    if (!cleanName) continue;

    const nameBuf = Buffer.from(cleanName, "utf8");
    const rawBuf = Buffer.from(entry.content || "", "utf8");
    const compressed = zlib.deflateRawSync(rawBuf);
    const crc = crc32Bytes(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

async function startServer() {
  const app = express();
  app.use((req: Request, res: Response, next: () => void) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: "25mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, app: "VN NEO" });
  });

  app.post(
    "/api/chat/stream",
    requireVerifiedAuth,
    async (req: Request, res: Response) => {
    const body = req.body as ChatStreamBody;

    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      res.status(400).json({ error: "Pesan tidak boleh kosong." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    res.write(": stream-open\n\n");

    const controller = new AbortController();
    let closed = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        closed = true;
        controller.abort();
      }
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const systemInstruction = buildSystemInstruction(body);
      const outcome = await runTextStreamWithFallback({
        messages: body.messages,
        systemInstruction,
        modelMode: body.modelMode || "auto",
        useSearch: Boolean(body.useSearch),
        useDeepThink: Boolean(body.useDeepThink),
        language: body.language || "id",
        signal: controller.signal,
        onEvent: (event) => {
          sendEvent(event);
        },
      });

      if (!closed) {
        sendEvent({
          type: "done",
          providerId: outcome.providerId,
          usedFallback: outcome.usedFallback,
        });
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat menghubungi layanan AI.";
      const category =
        err instanceof TextEngineError ? err.category : "upstream_error";
      console.error(`[/api/chat/stream] ${category}:`, message);
      if (!closed) {
        sendEvent({ type: "error", error: message, category });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post(
    "/api/chat/title",
    requireVerifiedAuth,
    async (req: Request, res: Response) => {
      try {
        const { prompt, language } = req.body as {
          prompt?: string;
          language?: "id" | "en";
        };
        const title = await generateChatTitleWithFallback({
          prompt: prompt || "",
          language: language === "en" ? "en" : "id",
        });
        res.json({ title });
      } catch {
        res.json({ title: "Obrolan baru" });
      }
    }
  );

  app.get(
    "/api/image/providers",
    requireVerifiedAuth,
    (_req: Request, res: Response) => {
      const providers = listImageProviderCapabilities();
      res.json({
        providers,
        hasConfiguredProvider: providers.some((p) => p.configured),
      });
    }
  );

  app.post(
    "/api/image/generate",
    requireVerifiedAuth,
    async (req: Request, res: Response) => {
      const controller = new AbortController();
      req.on("close", () => {
        if (!res.writableEnded) controller.abort();
      });

      try {
        const {
          prompt,
          aspectRatio,
          referenceImage,
          referenceMimeType,
          strength,
          mode,
          preferredProviderId,
        } = req.body as {
          prompt?: string;
          aspectRatio?: string;
          referenceImage?: string;
          referenceMimeType?: string;
          strength?: number;
          mode?: "generate" | "edit";
          preferredProviderId?: string;
        };

        const resolvedMode =
          mode === "edit" || Boolean(referenceImage) ? "edit" : "generate";

        const result = await runImagePipeline({
          mode: resolvedMode,
          prompt: prompt || "",
          aspectRatio,
          strength,
          referenceImageData: referenceImage,
          referenceMimeType,
          preferredProviderId,
          signal: controller.signal,
        });

        res.json({
          url: result.image.dataUrl,
          mimeType: result.image.mimeType,
          width: result.image.width,
          height: result.image.height,
          sizeBytes: result.image.sizeBytes,
          prompt: result.compiledPrompt,
          aspectRatio: result.aspectRatio,
          mode: result.mode,
          providerId: result.providerId,
          providerName: result.providerName,
          modelId: result.modelId,
          watermarkFree: result.watermarkFree,
        });
      } catch (err: unknown) {
        if (err instanceof ImageEngineError) {
          console.error(
            `[/api/image/generate] ${err.category} (${err.statusCode}):`,
            err.message
          );
          res.status(err.statusCode).json({
            error: err.message,
            category: err.category,
            attempts: err.attempts,
          });
          return;
        }
        const message =
          err instanceof Error ? err.message : "Gagal memproses gambar.";
        console.error("[/api/image/generate] unexpected error:", message);
        res.status(500).json({ error: message, category: "upstream_error" });
      }
    }
  );

  app.post(
    "/api/image/edit",
    requireVerifiedAuth,
    async (req: Request, res: Response) => {
      const controller = new AbortController();
      req.on("close", () => {
        if (!res.writableEnded) controller.abort();
      });

      try {
        const {
          prompt,
          aspectRatio,
          referenceImage,
          referenceMimeType,
          strength,
          preferredProviderId,
        } = req.body as {
          prompt?: string;
          aspectRatio?: string;
          referenceImage?: string;
          referenceMimeType?: string;
          strength?: number;
          preferredProviderId?: string;
        };

        const result = await runImagePipeline({
          mode: "edit",
          prompt: prompt || "",
          aspectRatio,
          strength,
          referenceImageData: referenceImage,
          referenceMimeType,
          preferredProviderId,
          signal: controller.signal,
        });

        res.json({
          url: result.image.dataUrl,
          mimeType: result.image.mimeType,
          width: result.image.width,
          height: result.image.height,
          sizeBytes: result.image.sizeBytes,
          prompt: result.compiledPrompt,
          aspectRatio: result.aspectRatio,
          mode: "edit",
          providerId: result.providerId,
          providerName: result.providerName,
          modelId: result.modelId,
          watermarkFree: result.watermarkFree,
        });
      } catch (err: unknown) {
        if (err instanceof ImageEngineError) {
          console.error(
            `[/api/image/edit] ${err.category} (${err.statusCode}):`,
            err.message
          );
          res.status(err.statusCode).json({
            error: err.message,
            category: err.category,
            attempts: err.attempts,
          });
          return;
        }
        const message =
          err instanceof Error ? err.message : "Gagal mengedit gambar.";
        console.error("[/api/image/edit] unexpected error:", message);
        res.status(500).json({ error: message, category: "upstream_error" });
      }
    }
  );

  const ttsModelCooldownUntil = new Map<string, number>();

  function isQuotaOrRateLimitError(err: unknown): {
    isQuota: boolean;
    status: number;
    cooldownMs: number;
  } {
    const raw =
      err instanceof Error ? err.message : String(err || "TTS error");
    const lower = raw.toLowerCase();
    const statusProp = Number(
      (err as { status?: number; statusCode?: number })?.status ??
        (err as { statusCode?: number })?.statusCode ??
        0
    );
    const isQuota =
      statusProp === 429 ||
      /429|resource_exhausted|quota|rate limit|retry in/i.test(lower);

    let cooldownMs = 10 * 60 * 1000;
    const retryMatch = /"retryDelay"\s*:\s*"(\d+)s"/i.exec(raw);
    if (retryMatch) {
      const secs = Number(retryMatch[1]);
      if (Number.isFinite(secs) && secs > 0) {
        cooldownMs = Math.min(secs * 1000, 60 * 60 * 1000);
      }
    }
    return { isQuota, status: statusProp || (isQuota ? 429 : 500), cooldownMs };
  }

  app.post(
    "/api/tts",
    requireVerifiedAuth,
    async (req: Request, res: Response) => {
      try {
        const { text, voicePreset } = req.body as {
          text?: string;
          voicePreset?: "rara_jkt" | "nadia_chill" | "bintang_bright";
        };

        const cleaned = cleanTextForSpeech(text || "");
        if (!cleaned) {
          res.status(400).json({ error: "Teks suara kosong." });
          return;
        }

        if (!process.env.GEMINI_API_KEY?.trim()) {
          res.status(503).json({
            error: "Layanan suara server belum dikonfigurasi.",
            category: "not_configured",
            useBrowserFallback: true,
          });
          return;
        }

        const ai = getAiClient("v1beta");

        let voiceName = "Kore";
        let style =
          "Speak as Rara, a cute, playful, expressive young Indonesian woman from Jakarta. Natural casual conversational cadence, lively and warm, never stiff or robotic.";

        if (voicePreset === "nadia_chill") {
          voiceName = "Zephyr";
          style =
            "Speak as Nadia, a warm, relaxed, charming young Indonesian woman from Jakarta. Smooth, friendly, intimate conversational tone, chill and natural, never robotic.";
        } else if (voicePreset === "bintang_bright") {
          voiceName = "Kore";
          style =
            "Speak as Bintang, an upbeat, bright, energetic young Indonesian woman from Jakarta. Cheerful, expressive, lively tone, never robotic.";
        }

        const candidateModels = [
          "gemini-3.8-flash-tts",
          "gemini-3.8-flash-lite-tts",
        ];
        const now = Date.now();
        const availableModels = candidateModels.filter(
          (m) => (ttsModelCooldownUntil.get(m) || 0) <= now
        );

        if (availableModels.length === 0) {
          res.status(429).json({
            error:
              "Kuota harian suara AI gratis sedang mencapai batas. Menggunakan suara perangkat.",
            category: "quota_exhausted",
            useBrowserFallback: true,
          });
          return;
        }

        let base64Audio: string | undefined;
        let sawQuota = false;
        let lastMsg = "Gagal menghasilkan suara.";

        for (const model of availableModels) {
          try {
            const ttsRes = await ai.models.generateContent({
              model,
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      text: cleaned,
                      speechMetadata: { style },
                    },
                  ],
                },
              ],
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
              },
            });
            base64Audio =
              ttsRes.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
            if (base64Audio) break;
          } catch (modelErr: unknown) {
            const info = isQuotaOrRateLimitError(modelErr);
            if (info.isQuota) {
              sawQuota = true;
              ttsModelCooldownUntil.set(model, Date.now() + info.cooldownMs);
              console.warn(
                `[/api/tts] quota_exhausted on ${model} (cooldown ${Math.round(info.cooldownMs / 1000)}s)`
              );
            } else {
              lastMsg =
                modelErr instanceof Error
                  ? modelErr.message.slice(0, 200)
                  : lastMsg;
            }
          }
        }

        if (base64Audio) {
          res.json({
            audioDataUrl: `data:audio/wav;base64,${base64Audio}`,
          });
          return;
        }

        if (sawQuota) {
          res.status(429).json({
            error:
              "Kuota harian suara AI gratis sedang mencapai batas. Menggunakan suara perangkat.",
            category: "quota_exhausted",
            useBrowserFallback: true,
          });
          return;
        }

        res.status(502).json({
          error: lastMsg || "Audio tidak tersedia dari server suara.",
          category: "upstream_error",
          useBrowserFallback: true,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message.slice(0, 200) : "Gagal menghasilkan suara.";
        console.warn("[/api/tts] error:", message);
        res.status(500).json({ error: message, useBrowserFallback: true });
      }
    }
  );

  app.post(
    "/api/files/bundle",
    requireVerifiedAuth,
    (req: Request, res: Response) => {
      try {
        const { projectName, files } = req.body as {
          projectName?: string;
          files?: Array<{ path?: string; filename?: string; content?: string }>;
        };

        if (!Array.isArray(files) || files.length === 0) {
          res.status(400).json({ error: "Daftar file kosong." });
          return;
        }

        const normalized = files
          .slice(0, 40)
          .map((f, idx) => ({
            path: String(f.path || f.filename || `file-${idx + 1}.txt`),
            content: String(f.content || ""),
          }));

        const zipBuffer = createZipBuffer(normalized);
        const safeBase =
          String(projectName || "vnneo-project")
            .replace(/[^a-zA-Z0-9_-]+/g, "-")
            .replace(/^-+|-+$/g, "") || "vnneo-project";
        const filename = `${safeBase}.zip`;

        res.json({
          filename,
          mimeType: "application/zip",
          size: zipBuffer.length,
          dataUrl: `data:application/zip;base64,${zipBuffer.toString("base64")}`,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Gagal membuat arsip ZIP.";
        res.status(500).json({ error: message });
      }
    }
  );

  app.get(
    "/api/ai/providers",
    requireVerifiedAuth,
    (_req: Request, res: Response) => {
      const text = getTextProviderCapabilities();
      const imageProviders = listImageProviderCapabilities();
      const apk = getAndroidBuildCapabilities();
      res.json({
        text,
        image: {
          providers: imageProviders,
          hasConfiguredProvider: imageProviders.some((p) => p.configured),
        },
        apk,
      });
    }
  );

  app.post(
    "/api/files/inspect-archive",
    requireVerifiedAuth,
    (req: Request, res: Response) => {
      try {
        const { filename, base64 } = req.body as {
          filename?: string;
          base64?: string;
        };
        if (!base64 || typeof base64 !== "string") {
          res.status(400).json({ error: "Konten file arsip tidak ditemukan." });
          return;
        }
        const cleaned = base64.includes(",") ? base64.split(",")[1] : base64;
        const buf = Buffer.from(cleaned.trim(), "base64");
        if (buf.length === 0 || buf.length > 25 * 1024 * 1024) {
          res.status(400).json({
            error: "Ukuran file arsip harus di bawah 25 MB.",
          });
          return;
        }
        const result = inspectArchiveBuffer(buf, filename || "archive.zip");
        res.json(result);
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Gagal memeriksa arsip ZIP/APK.";
        res.status(400).json({ error: message });
      }
    }
  );

  app.get(
    "/api/apk/capabilities",
    requireVerifiedAuth,
    (_req: Request, res: Response) => {
      res.json(getAndroidBuildCapabilities());
    }
  );

  app.post(
    "/api/apk/build",
    requireVerifiedAuth,
    async (req: Request, res: Response) => {
      try {
        const { appName, packageName, files } = req.body as {
          appName?: string;
          packageName?: string;
          files?: Array<{ path?: string; filename?: string; content?: string }>;
        };

        if (!Array.isArray(files) || files.length === 0) {
          res
            .status(400)
            .json({ error: "Daftar file proyek Android kosong.", category: "invalid_input" });
          return;
        }

        const normalizedFiles = files.map((f, idx) => ({
          path: String(f.path || f.filename || `file-${idx + 1}.txt`),
          content: String(f.content || ""),
        }));

        const outcome = await buildAndroidApk({
          appName,
          packageName,
          files: normalizedFiles,
        });

        res.json({
          artifactId: outcome.artifactId,
          filename: outcome.filename,
          mimeType: outcome.mimeType,
          sizeBytes: outcome.sizeBytes,
          downloadUrl: outcome.downloadPath,
          packageName: outcome.packageName,
          appName: outcome.appName,
          backend: outcome.backend,
          verifiedEntries: outcome.verifiedEntries,
        });
      } catch (err: unknown) {
        if (err instanceof ApkBuildError) {
          console.error(
            `[/api/apk/build] ${err.category} (${err.statusCode}):`,
            err.message
          );
          res.status(err.statusCode).json({
            error: err.message,
            category: err.category,
            details: err.details,
          });
          return;
        }
        const message =
          err instanceof Error ? err.message : "Gagal membuild file APK.";
        console.error("[/api/apk/build] error:", message);
        res.status(500).json({ error: message, category: "compile_error" });
      }
    }
  );

  app.get("/api/apk/download/:artifactId/:filename", (req: Request, res: Response) => {
    const artifactId = String(req.params.artifactId || "");
    const token = String(req.query.token || "");
    if (!verifyApkDownloadToken(artifactId, token)) {
      res.status(403).json({ error: "Token unduhan APK tidak valid atau kedaluwarsa." });
      return;
    }

    const filePath = resolveArtifactFilePath(artifactId);
    if (!filePath) {
      res.status(404).json({ error: "File APK tidak ditemukan atau sudah kedaluwarsa." });
      return;
    }

    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", 'attachment; filename="VNNEO_APP.apk"');
    res.sendFile(filePath);
  });

  app.use("/api", (req: Request, res: Response) => {
    res.status(404).json({
      error: `Endpoint API ${req.method} ${req.originalUrl} tidak tersedia. Gunakan endpoint API resmi dengan metode POST/GET yang sesuai.`,
      category: "not_found",
    });
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distPath, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Not Found");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`VN NEO server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
