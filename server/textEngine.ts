import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { Content, Part } from "@google/genai";

export type TextProviderId = "gemini" | "groq" | "custom-chat";

export type TextErrorCategory =
  | "quota_exhausted"
  | "rate_limited"
  | "auth_error"
  | "invalid_request"
  | "upstream_error"
  | "timeout"
  | "parse_error"
  | "empty_response"
  | "not_configured";

export class TextEngineError extends Error {
  statusCode: number;
  category: TextErrorCategory;
  providerId?: TextProviderId;
  fallbackEligible: boolean;

  constructor(
    message: string,
    statusCode: number,
    category: TextErrorCategory,
    providerId?: TextProviderId,
    fallbackEligible = true
  ) {
    super(message);
    this.name = "TextEngineError";
    this.statusCode = statusCode;
    this.category = category;
    this.providerId = providerId;
    this.fallbackEligible = fallbackEligible;
  }
}

export interface ChatAttachmentInput {
  name: string;
  mimeType: string;
  kind: "image" | "text";
  data: string;
}

export interface ChatMessageInput {
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachmentInput[];
}

export interface TextStreamOptions {
  messages: ChatMessageInput[];
  systemInstruction: string;
  modelMode: "auto" | "reasoning" | "fast";
  useSearch: boolean;
  useDeepThink: boolean;
  language: "id" | "en";
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onEvent: (event: {
    type: "thought" | "text" | "sources" | "notice";
    text?: string;
    sources?: Array<{ title: string; uri: string }>;
  }) => void;
}

export interface TextStreamResult {
  providerId: TextProviderId;
  providerName: string;
  model: string;
  usedFallback: boolean;
  textLength: number;
}

export interface TextProviderCapability {
  id: TextProviderId;
  name: string;
  configured: boolean;
  officialFreeTier: boolean;
  models: {
    auto: string;
    reasoning: string;
    fast: string;
    vision?: string;
  };
}

function redactSecrets(input: string): string {
  return String(input || "")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED_KEY]")
    .replace(/gsk_[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]")
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[0-9A-Za-z._-]{12,}/gi, "Bearer [REDACTED]");
}

function safeLog(
  level: "info" | "warn" | "error",
  context: string,
  meta: Record<string, unknown>
) {
  const safeMeta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    safeMeta[k] = typeof v === "string" ? redactSecrets(v).slice(0, 300) : v;
  }
  const line = `[VN NEO TextEngine] ${context} ${JSON.stringify(safeMeta)}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

function isAllowedProviderUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "169.254.169.254" ||
      host.startsWith("169.254.") ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getGeminiModels() {
  return {
    auto: process.env.GEMINI_MODEL_AUTO || "gemini-3.1-flash-lite",
    reasoning: process.env.GEMINI_MODEL_REASONING || "gemini-4-hydrogen",
    fast: process.env.GEMINI_MODEL_FAST || "gemini-3.1-flash-lite",
  };
}

export function getGroqModels() {
  return {
    auto: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    reasoning: process.env.GROQ_REASONING_MODEL || process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    fast: process.env.GROQ_FAST_MODEL || "llama-3.1-8b-instant",
    vision:
      process.env.GROQ_VISION_MODEL ||
      "meta-llama/llama-4-scout-17b-16e-instruct",
  };
}

export function getCustomChatModels() {
  const model = process.env.CUSTOM_CHAT_PROVIDER_MODEL || "gpt-4o-mini";
  return {
    auto: model,
    reasoning: model,
    fast: model,
  };
}

export function getConfiguredProviderOrder(): TextProviderId[] {
  const primaryRaw = (process.env.AI_TEXT_PRIMARY_PROVIDER || "gemini")
    .trim()
    .toLowerCase() as TextProviderId;
  const fallbackRaw = (process.env.AI_TEXT_FALLBACK_PROVIDER || "groq")
    .trim()
    .toLowerCase();

  const valid: TextProviderId[] = ["gemini", "groq", "custom-chat"];
  const order: TextProviderId[] = [];
  if (valid.includes(primaryRaw)) order.push(primaryRaw);
  else order.push("gemini");

  if (fallbackRaw !== "none" && valid.includes(fallbackRaw as TextProviderId)) {
    const fb = fallbackRaw as TextProviderId;
    if (!order.includes(fb)) order.push(fb);
  }

  for (const id of valid) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

export function isTextProviderConfigured(id: TextProviderId): boolean {
  if (id === "gemini") {
    return Boolean(process.env.GEMINI_API_KEY?.trim());
  }
  if (id === "groq") {
    return Boolean(process.env.GROQ_API_KEY?.trim());
  }
  if (id === "custom-chat") {
    const url = process.env.CUSTOM_CHAT_PROVIDER_URL?.trim() || "";
    const key = process.env.CUSTOM_CHAT_PROVIDER_KEY?.trim() || "";
    return Boolean(url && isAllowedProviderUrl(url) && key);
  }
  return false;
}

export function getTextProviderCapabilities(): {
  order: TextProviderId[];
  providers: TextProviderCapability[];
} {
  const order = getConfiguredProviderOrder();
  const providers: TextProviderCapability[] = [
    {
      id: "gemini",
      name: "Google Gemini API (Free Tier Flash)",
      configured: isTextProviderConfigured("gemini"),
      officialFreeTier: true,
      models: getGeminiModels(),
    },
    {
      id: "groq",
      name: "Groq API (Free Tier)",
      configured: isTextProviderConfigured("groq"),
      officialFreeTier: true,
      models: getGroqModels(),
    },
    {
      id: "custom-chat",
      name: "Custom OpenAI-Compatible Provider",
      configured: isTextProviderConfigured("custom-chat"),
      officialFreeTier: false,
      models: getCustomChatModels(),
    },
  ];
  return { order, providers };
}

function buildGeminiContents(messages: ChatMessageInput[]): Content[] {
  return messages.map((msg) => {
    const parts: Part[] = [];
    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if (att.kind === "image" && att.data) {
          const base64Data = att.data.includes(",")
            ? att.data.split(",")[1]
            : att.data;
          parts.push({
            inlineData: {
              mimeType: att.mimeType || "image/png",
              data: base64Data,
            },
          });
        } else if (att.kind === "text" && att.data) {
          parts.push({
            text: `[File terlampir: ${att.name}]\n\`\`\`\n${att.data}\n\`\`\``,
          });
        }
      }
    }
    if (msg.content && msg.content.trim().length > 0) {
      parts.push({ text: msg.content });
    } else if (parts.length === 0) {
      parts.push({ text: " " });
    }
    return {
      role: msg.role === "assistant" ? "model" : "user",
      parts,
    };
  });
}

function classifyGeminiError(err: unknown): TextEngineError {
  const rawMessage =
    err instanceof Error ? err.message : String(err || "Unknown Gemini error");
  const lower = rawMessage.toLowerCase();
  const statusProp = Number(
    (err as { status?: number; statusCode?: number })?.status ??
      (err as { statusCode?: number })?.statusCode ??
      0
  );

  if (
    statusProp === 429 ||
    /resource_exhausted|quota|rate limit|too many requests/i.test(lower)
  ) {
    return new TextEngineError(
      "Kuota gratis Google Gemini sedang mencapai batas atau habis.",
      429,
      "quota_exhausted",
      "gemini",
      true
    );
  }

  if (
    statusProp === 401 ||
    statusProp === 403 ||
    /api_key_invalid|permission_denied|unauthenticated|invalid api key/i.test(
      lower
    )
  ) {
    return new TextEngineError(
      "Kredensial Google Gemini API ditolak atau belum valid.",
      statusProp === 403 ? 403 : 401,
      "auth_error",
      "gemini",
      true
    );
  }

  if (
    statusProp === 400 ||
    /invalid_argument|bad request|unsupported|safety/i.test(lower)
  ) {
    return new TextEngineError(
      `Permintaan tidak valid untuk Gemini: ${redactSecrets(rawMessage).slice(0, 180)}`,
      400,
      "invalid_request",
      "gemini",
      false
    );
  }

  if (/abort|timeout|etimedout|econnreset/i.test(lower)) {
    return new TextEngineError(
      "Koneksi ke Google Gemini terputus atau timeout.",
      504,
      "timeout",
      "gemini",
      true
    );
  }

  return new TextEngineError(
    `Gangguan layanan Google Gemini: ${redactSecrets(rawMessage).slice(0, 180)}`,
    statusProp >= 400 ? statusProp : 503,
    "upstream_error",
    "gemini",
    true
  );
}

async function streamWithGemini(opts: TextStreamOptions): Promise<{
  model: string;
  textLength: number;
}> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new TextEngineError(
      "GEMINI_API_KEY belum diatur di server.",
      503,
      "not_configured",
      "gemini",
      true
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const models = getGeminiModels();
  const isDeepThink = Boolean(opts.useDeepThink) || opts.modelMode === "reasoning";
  const hasImages = opts.messages.some((m) =>
    m.attachments?.some((a) => a.kind === "image")
  );
  const needsFlashHydrogen = isDeepThink || Boolean(opts.useSearch) || hasImages;
  const model =
    opts.modelMode === "fast" && !needsFlashHydrogen
      ? models.fast
      : needsFlashHydrogen
        ? models.reasoning
        : models.auto;

  const config: Record<string, unknown> = {
    systemInstruction: opts.systemInstruction,
  };

  if (model === "gemini-4-hydrogen") {
    config.thinkingConfig = isDeepThink
      ? { thinkingLevel: ThinkingLevel.HIGH, includeThoughts: true }
      : { thinkingLevel: ThinkingLevel.LOW };
  }

  if (opts.useSearch) {
    config.tools = [{ googleSearch: {} }];
  }

  const contents = buildGeminiContents(opts.messages);
  let textLength = 0;
  let thoughtLength = 0;

  try {
    const stream = await ai.models.generateContentStream({
      model,
      contents,
      config,
    });

    const seenUris = new Set<string>();
    const collectedSources: Array<{ title: string; uri: string }> = [];

    for await (const chunk of stream) {
      if (opts.signal?.aborted) {
        throw new TextEngineError(
          "Permintaan dibatalkan.",
          499,
          "timeout",
          "gemini",
          false
        );
      }

      const candidates = chunk.candidates;
      const parts = candidates?.[0]?.content?.parts;

      if (parts && parts.length > 0) {
        for (const part of parts) {
          if (!part.text) continue;
          if ((part as { thought?: boolean }).thought) {
            thoughtLength += part.text.length;
            opts.onEvent({ type: "thought", text: part.text });
          } else {
            textLength += part.text.length;
            opts.onEvent({ type: "text", text: part.text });
          }
        }
      } else if (chunk.text) {
        textLength += chunk.text.length;
        opts.onEvent({ type: "text", text: chunk.text });
      }

      const groundingChunks =
        candidates?.[0]?.groundingMetadata?.groundingChunks;
      if (Array.isArray(groundingChunks)) {
        for (const gc of groundingChunks) {
          const uri = gc.web?.uri;
          const title = gc.web?.title;
          if (uri && !seenUris.has(uri)) {
            seenUris.add(uri);
            collectedSources.push({ title: title || uri, uri });
          }
        }
      }
    }

    if (collectedSources.length > 0 && !opts.signal?.aborted) {
      opts.onEvent({ type: "sources", sources: collectedSources });
    }

    if (textLength === 0 && thoughtLength === 0) {
      throw new TextEngineError(
        "Google Gemini mengembalikan respons kosong.",
        502,
        "empty_response",
        "gemini",
        true
      );
    }

    return { model, textLength };
  } catch (err: unknown) {
    if (err instanceof TextEngineError) {
      if (textLength > 0) {
        err.fallbackEligible = false;
      }
      throw err;
    }
    const classified = classifyGeminiError(err);
    if (textLength > 0) {
      classified.fallbackEligible = false;
    }
    throw classified;
  }
}

type OpenAiRoleMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
};

function toOpenAiCompatibleMessages(
  systemInstruction: string,
  messages: ChatMessageInput[],
  supportsVision: boolean
): OpenAiRoleMessage[] {
  const out: OpenAiRoleMessage[] = [
    { role: "system", content: systemInstruction },
  ];

  for (const msg of messages) {
    const imageAtts =
      msg.attachments?.filter((a) => a.kind === "image" && a.data) || [];
    const textAtts =
      msg.attachments?.filter((a) => a.kind === "text" && a.data) || [];

    const textSections: string[] = [];
    for (const att of textAtts) {
      textSections.push(
        `[File terlampir: ${att.name}]\n\`\`\`\n${att.data}\n\`\`\``
      );
    }
    if (msg.content && msg.content.trim().length > 0) {
      textSections.push(msg.content);
    }
    const combinedText = textSections.join("\n\n").trim() || " ";

    if (msg.role === "user" && supportsVision && imageAtts.length > 0) {
      const multiParts: Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      > = [{ type: "text", text: combinedText }];

      for (const img of imageAtts) {
        const dataUrl = img.data.startsWith("data:")
          ? img.data
          : `data:${img.mimeType || "image/png"};base64,${img.data}`;
        multiParts.push({ type: "image_url", image_url: { url: dataUrl } });
      }
      out.push({ role: "user", content: multiParts });
    } else {
      const note =
        !supportsVision && imageAtts.length > 0
          ? `[Pengguna melampirkan ${imageAtts.length} gambar]\n\n`
          : "";
      out.push({
        role: msg.role === "assistant" ? "assistant" : "user",
        content: `${note}${combinedText}`,
      });
    }
  }

  return out;
}

function classifyOpenAiHttpError(
  providerId: TextProviderId,
  providerName: string,
  status: number,
  bodyText: string
): TextEngineError {
  const lower = bodyText.toLowerCase();
  let apiMessage = "";
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    apiMessage = parsed.error?.message || "";
  } catch {
    apiMessage = bodyText.slice(0, 200);
  }

  if (status === 401 || status === 403) {
    return new TextEngineError(
      `Kredensial ${providerName} ditolak (${status}).`,
      status,
      "auth_error",
      providerId,
      true
    );
  }

  if (
    status === 429 ||
    status === 402 ||
    /quota|rate limit|tokens per minute|requests per minute|limit_exceeded/i.test(
      lower
    )
  ) {
    return new TextEngineError(
      `Kuota atau batas permintaan ${providerName} tercapai (${status}).`,
      429,
      "quota_exhausted",
      providerId,
      true
    );
  }

  if (status === 400 || status === 422) {
    return new TextEngineError(
      `Permintaan ditolak oleh ${providerName}: ${redactSecrets(apiMessage || bodyText).slice(0, 180)}`,
      400,
      "invalid_request",
      providerId,
      false
    );
  }

  if (status === 408 || status === 504) {
    return new TextEngineError(
      `Koneksi ke ${providerName} timeout (HTTP ${status}).`,
      504,
      "timeout",
      providerId,
      true
    );
  }

  return new TextEngineError(
    `Gangguan server ${providerName} (HTTP ${status}): ${redactSecrets(apiMessage).slice(0, 160)}`,
    status >= 500 ? status : 503,
    "upstream_error",
    providerId,
    true
  );
}

interface OpenAiChunkPayload {
  error?: { message?: string; code?: string };
  choices?: Array<{
    delta?: { content?: string; reasoning_content?: string };
    message?: { content?: string };
    text?: string;
    finish_reason?: string | null;
  }>;
}

async function streamOpenAiCompatibleProvider(params: {
  providerId: "groq" | "custom-chat";
  providerName: string;
  endpointUrl: string;
  apiKey: string;
  model: string;
  supportsVision: boolean;
  opts: TextStreamOptions;
}): Promise<{ model: string; textLength: number }> {
  const {
    providerId,
    providerName,
    endpointUrl,
    apiKey,
    model,
    supportsVision,
    opts,
  } = params;

  if (!apiKey || !endpointUrl || !isAllowedProviderUrl(endpointUrl)) {
    throw new TextEngineError(
      `Provider ${providerName} belum dikonfigurasi dengan endpoint & kunci yang valid.`,
      503,
      "not_configured",
      providerId,
      true
    );
  }

  const fetchFn = opts.fetchImpl || fetch;
  const controller = new AbortController();
  const timeoutMs = 45_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onExternalAbort, { once: true });

  let textLength = 0;

  try {
    const messagesPayload = toOpenAiCompatibleMessages(
      opts.systemInstruction,
      opts.messages,
      supportsVision
    );

    const res = await fetchFn(endpointUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream, application/json",
      },
      body: JSON.stringify({
        model,
        messages: messagesPayload,
        stream: true,
        temperature: opts.modelMode === "reasoning" ? 0.4 : 0.7,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw classifyOpenAiHttpError(providerId, providerName, res.status, errText);
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();

    // Reject disguised HTML pages returned with HTTP 200
    if (contentType.includes("text/html")) {
      throw new TextEngineError(
        `${providerName} mengembalikan halaman HTML alih-alih respons AI (HTTP 200).`,
        502,
        "parse_error",
        providerId,
        true
      );
    }

    // Handle non-streaming JSON responses cleanly on HTTP 200
    if (contentType.includes("application/json")) {
      const rawJson = await res.text();
      if (!rawJson.trim()) {
        throw new TextEngineError(
          `${providerName} mengembalikan body JSON kosong (HTTP 200).`,
          502,
          "empty_response",
          providerId,
          true
        );
      }

      let parsed: OpenAiChunkPayload;
      try {
        parsed = JSON.parse(rawJson) as OpenAiChunkPayload;
      } catch {
        throw new TextEngineError(
          `Respons JSON dari ${providerName} tidak valid atau terpotong (HTTP 200).`,
          502,
          "parse_error",
          providerId,
          true
        );
      }

      if (parsed.error?.message) {
        throw new TextEngineError(
          parsed.error.message,
          502,
          "upstream_error",
          providerId,
          true
        );
      }

      const content =
        parsed.choices?.[0]?.message?.content ??
        parsed.choices?.[0]?.delta?.content ??
        parsed.choices?.[0]?.text ??
        "";

      if (!content.trim()) {
        throw new TextEngineError(
          `${providerName} mengembalikan respons teks kosong.`,
          502,
          "empty_response",
          providerId,
          true
        );
      }

      textLength = content.length;
      opts.onEvent({ type: "text", text: content });
      return { model, textLength };
    }

    // Process SSE stream (text/event-stream or chunked stream)
    if (!res.body) {
      throw new TextEngineError(
        `${providerName} tidak mengirimkan body stream.`,
        502,
        "empty_response",
        providerId,
        true
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let parseErrors = 0;

    const processLine = (rawLine: string) => {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith(":")) return;

      // Also catch accidental JSON error or HTML returned without application/json header
      if (trimmed.startsWith("<!doctype") || trimmed.startsWith("<html")) {
        throw new TextEngineError(
          `${providerName} mengembalikan HTML pada stream HTTP 200.`,
          502,
          "parse_error",
          providerId,
          true
        );
      }

      let jsonPayload = "";
      if (trimmed.startsWith("data:")) {
        jsonPayload = trimmed.slice(5).trim();
      } else if (trimmed.startsWith("{")) {
        jsonPayload = trimmed;
      } else {
        return;
      }

      if (!jsonPayload || jsonPayload === "[DONE]") return;

      let chunkObj: OpenAiChunkPayload;
      try {
        chunkObj = JSON.parse(jsonPayload) as OpenAiChunkPayload;
      } catch {
        parseErrors++;
        return;
      }

      if (chunkObj.error?.message) {
        throw new TextEngineError(
          chunkObj.error.message,
          502,
          "upstream_error",
          providerId,
          textLength === 0
        );
      }

      const choice = chunkObj.choices?.[0];
      if (!choice) return;

      if (choice.delta?.reasoning_content) {
        opts.onEvent({ type: "thought", text: choice.delta.reasoning_content });
      }
      const deltaText =
        choice.delta?.content ?? choice.message?.content ?? choice.text ?? "";
      if (deltaText) {
        textLength += deltaText.length;
        opts.onEvent({ type: "text", text: deltaText });
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        processLine(line);
      }
    }

    // Flush trailing decoded bytes & last line
    buffer += decoder.decode();
    if (buffer.trim()) {
      processLine(buffer);
    }

    if (textLength === 0) {
      if (parseErrors > 0) {
        throw new TextEngineError(
          `Respons stream ${providerName} tidak dapat di-parse sebagai JSON yang valid.`,
          502,
          "parse_error",
          providerId,
          true
        );
      }
      throw new TextEngineError(
        `${providerName} mengembalikan respons stream kosong.`,
        502,
        "empty_response",
        providerId,
        true
      );
    }

    return { model, textLength };
  } catch (err: unknown) {
    if (err instanceof TextEngineError) {
      if (textLength > 0) err.fallbackEligible = false;
      throw err;
    }
    const isAbort =
      (err as { name?: string })?.name === "AbortError" ||
      controller.signal.aborted;
    throw new TextEngineError(
      isAbort
        ? opts.signal?.aborted
          ? "Permintaan dibatalkan."
          : `Timeout menghubungi ${providerName} (${Math.round(timeoutMs / 1000)} detik).`
        : `Koneksi ke ${providerName} terputus: ${err instanceof Error ? redactSecrets(err.message) : "Network error"}`,
      isAbort ? (opts.signal?.aborted ? 499 : 504) : 503,
      isAbort ? "timeout" : "upstream_error",
      providerId,
      textLength === 0 && !opts.signal?.aborted
    );
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onExternalAbort);
  }
}

async function runSingleTextProvider(
  providerId: TextProviderId,
  opts: TextStreamOptions
): Promise<{ model: string; textLength: number }> {
  if (providerId === "gemini") {
    return await streamWithGemini(opts);
  }

  if (providerId === "groq") {
    const models = getGroqModels();
    const hasImages = opts.messages.some((m) =>
      m.attachments?.some((a) => a.kind === "image")
    );
    const model = hasImages
      ? models.vision
      : opts.modelMode === "fast"
        ? models.fast
        : opts.modelMode === "reasoning"
          ? models.reasoning
          : models.auto;

    return await streamOpenAiCompatibleProvider({
      providerId: "groq",
      providerName: "Groq Free Tier",
      endpointUrl:
        process.env.GROQ_API_URL ||
        "https://api.groq.com/openai/v1/chat/completions",
      apiKey: process.env.GROQ_API_KEY?.trim() || "",
      model,
      supportsVision: hasImages,
      opts,
    });
  }

  const customModels = getCustomChatModels();
  return await streamOpenAiCompatibleProvider({
    providerId: "custom-chat",
    providerName: "Custom AI Provider",
    endpointUrl: process.env.CUSTOM_CHAT_PROVIDER_URL?.trim() || "",
    apiKey: process.env.CUSTOM_CHAT_PROVIDER_KEY?.trim() || "",
    model: customModels.auto,
    supportsVision: false,
    opts,
  });
}

export async function runTextStreamWithFallback(
  opts: TextStreamOptions
): Promise<TextStreamResult> {
  const order = getConfiguredProviderOrder();
  const configured = order.filter((id) => isTextProviderConfigured(id));

  if (configured.length === 0) {
    throw new TextEngineError(
      "Belum ada provider AI yang dikonfigurasi di server. Tambahkan GEMINI_API_KEY (Free Tier) atau GROQ_API_KEY (Free Tier) pada Secrets server.",
      503,
      "not_configured"
    );
  }

  let lastError: TextEngineError | null = null;
  let quotaNoticeSent = false;

  for (let i = 0; i < configured.length; i++) {
    const providerId = configured[i];
    const providerName =
      providerId === "gemini"
        ? "Google Gemini"
        : providerId === "groq"
          ? "Groq"
          : "Custom AI";
    const isFallback = i > 0;

    let emittedAny = false;
    const wrappedOpts: TextStreamOptions = {
      ...opts,
      onEvent: (ev) => {
        if (ev.type === "text" && ev.text) {
          emittedAny = true;
        }
        opts.onEvent(ev);
      },
    };

    try {
      safeLog("info", "dispatch", {
        providerId,
        attemptIndex: i,
        modelMode: opts.modelMode,
      });

      const outcome = await runSingleTextProvider(providerId, wrappedOpts);

      safeLog("info", "success", {
        providerId,
        model: outcome.model,
        usedFallback: isFallback,
        textLength: outcome.textLength,
      });

      return {
        providerId,
        providerName,
        model: outcome.model,
        usedFallback: isFallback,
        textLength: outcome.textLength,
      };
    } catch (err: unknown) {
      const te =
        err instanceof TextEngineError
          ? err
          : new TextEngineError(
              err instanceof Error ? err.message : "Provider gagal merespons.",
              503,
              "upstream_error",
              providerId,
              true
            );
      lastError = te;

      safeLog("warn", "provider_failed", {
        providerId,
        category: te.category,
        statusCode: te.statusCode,
        fallbackEligible: te.fallbackEligible,
        emittedAny,
        message: te.message,
      });

      // Never blindly fall back on user 400 errors, aborts, or after partial text was already streamed
      if (opts.signal?.aborted || emittedAny || !te.fallbackEligible) {
        throw te;
      }

      const nextProvider = configured[i + 1];
      if (nextProvider && !quotaNoticeSent && te.category === "quota_exhausted") {
        quotaNoticeSent = true;
        const noticeText =
          opts.language === "en"
            ? `*Notice: Primary free quota reached; automatically switching to backup provider (${nextProvider === "groq" ? "Groq" : nextProvider}).*\n\n`
            : `*Info: Kuota provider utama sedang penuh, otomatis beralih ke provider cadangan (${nextProvider === "groq" ? "Groq" : nextProvider}).*\n\n`;
        opts.onEvent({ type: "notice", text: noticeText });
      }
    }
  }

  throw (
    lastError ||
    new TextEngineError(
      "Semua provider AI yang dikonfigurasi gagal merespons. Silakan coba beberapa saat lagi.",
      503,
      "upstream_error"
    )
  );
}

export async function generateChatTitleWithFallback(params: {
  prompt: string;
  language: "id" | "en";
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const fallbackTitle = params.language === "en" ? "New chat" : "Obrolan baru";
  const cleanedPrompt = String(params.prompt || "").trim().slice(0, 500);
  if (!cleanedPrompt) return fallbackTitle;

  const order = getConfiguredProviderOrder().filter((id) =>
    isTextProviderConfigured(id)
  );

  for (const providerId of order) {
    try {
      if (providerId === "gemini") {
        const ai = new GoogleGenAI({
          apiKey: process.env.GEMINI_API_KEY?.trim(),
          httpOptions: { headers: { "User-Agent": "aistudio-build" } },
        });
        const response = await ai.models.generateContent({
          model: getGeminiModels().fast,
          contents: `Generate a concise 3 to 5 word title summarizing this user message. Return ONLY the title text without quotes, markdown, or trailing punctuation.\n\nUser message: ${cleanedPrompt}`,
          config: {
            systemInstruction:
              params.language === "en"
                ? "Return a short 3-5 word chat title in the same language as the user message."
                : "Kembalikan judul obrolan singkat 3-5 kata dalam bahasa yang sama dengan pesan pengguna. Tanpa tanda kutip.",
          },
        });
        const title = (response.text || "")
          .trim()
          .replace(/^["']|["']$/g, "")
          .slice(0, 60);
        if (title) return title;
      } else if (providerId === "groq") {
        const fetchFn = params.fetchImpl || fetch;
        const res = await fetchFn(
          process.env.GROQ_API_URL ||
            "https://api.groq.com/openai/v1/chat/completions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${process.env.GROQ_API_KEY?.trim() || ""}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: getGroqModels().fast,
              stream: false,
              max_tokens: 30,
              messages: [
                {
                  role: "system",
                  content:
                    params.language === "en"
                      ? "Return ONLY a concise 3-5 word chat title without quotes."
                      : "Kembalikan HANYA judul obrolan singkat 3-5 kata tanpa tanda kutip.",
                },
                { role: "user", content: cleanedPrompt },
              ],
            }),
          }
        );
        if (res.ok) {
          const json = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const title = (json.choices?.[0]?.message?.content || "")
            .trim()
            .replace(/^["']|["']$/g, "")
            .slice(0, 60);
          if (title) return title;
        }
      }
    } catch {
      // try next provider
    }
  }

  return fallbackTitle;
}
