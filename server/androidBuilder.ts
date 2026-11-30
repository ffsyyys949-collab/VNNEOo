import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import zlib from "zlib";
import { execFile, execFileSync } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const ARTIFACT_DIR = path.join(os.tmpdir(), "vnneo-apk-artifacts");
const BUILD_WORK_DIR = path.join(os.tmpdir(), "vnneo-apk-builds");
const SIGNING_SECRET =
  process.env.APK_TOKEN_SECRET || crypto.randomBytes(32).toString("hex");

export interface ArchiveFileEntry {
  path: string;
  compressedSize: number;
  uncompressedSize: number;
  isText: boolean;
  content?: string;
}

export interface InspectedArchiveResult {
  archiveName: string;
  isApk: boolean;
  isAndroidProject: boolean;
  totalEntries: number;
  entries: ArchiveFileEntry[];
  summaryText: string;
}

export interface AndroidBuildCapabilities {
  canBuildApk: boolean;
  activeBackend:
    | "local-android-sdk"
    | "remote-build-service"
    | "github-actions"
    | "none";
  hasJava: boolean;
  hasGradle: boolean;
  hasAndroidSdk: boolean;
  hasRemoteService: boolean;
  hasGithubRunner: boolean;
}

export interface ApkBuildInputFile {
  path: string;
  content: string;
}

export interface ApkBuildOutcome {
  artifactId: string;
  filename: string;
  mimeType: "application/vnd.android.package-archive";
  sizeBytes: number;
  downloadPath: string;
  packageName: string;
  appName: string;
  backend: string;
  verifiedEntries: string[];
}

export class ApkBuildError extends Error {
  statusCode: number;
  category:
    | "toolchain_unavailable"
    | "compile_error"
    | "invalid_input"
    | "invalid_apk"
    | "remote_error"
    | "timeout";
  details?: string;

  constructor(
    message: string,
    statusCode: number,
    category: ApkBuildError["category"],
    details?: string
  ) {
    super(message);
    this.name = "ApkBuildError";
    this.statusCode = statusCode;
    this.category = category;
    this.details = details;
  }
}

const TEXT_EXTENSIONS = new Set([
  ".kt",
  ".kts",
  ".java",
  ".xml",
  ".gradle",
  ".properties",
  ".pro",
  ".proguard",
  ".json",
  ".js",
  ".ts",
  ".tsx",
  ".jsx",
  ".html",
  ".htm",
  ".css",
  ".lua",
  ".luau",
  ".cs",
  ".py",
  ".sh",
  ".yml",
  ".yaml",
  ".md",
  ".txt",
  ".sql",
  ".php",
  ".c",
  ".cpp",
  ".h",
]);

function hasBinary(cmd: string): boolean {
  try {
    execFileSync("which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function isAllowedBuildServiceUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase();
    // Block cloud link-local metadata IP always
    if (host === "169.254.169.254" || host.startsWith("169.254.")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getAndroidBuildCapabilities(): AndroidBuildCapabilities {
  const hasJava = hasBinary("java") && hasBinary("javac");
  const hasGradle = hasBinary("gradle");
  const androidSdkRoot =
    process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || "";
  const hasAndroidSdk = Boolean(androidSdkRoot && fs.existsSync(androidSdkRoot));

  const remoteUrl = process.env.ANDROID_BUILD_SERVICE_URL || "";
  const hasRemoteService = Boolean(
    remoteUrl && isAllowedBuildServiceUrl(remoteUrl)
  );

  const hasGithubRunner = Boolean(
    process.env.GITHUB_BUILD_TOKEN &&
      process.env.GITHUB_BUILD_REPO &&
      /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(process.env.GITHUB_BUILD_REPO)
  );

  let activeBackend: AndroidBuildCapabilities["activeBackend"] = "none";
  if (hasJava && hasGradle && hasAndroidSdk) {
    activeBackend = "local-android-sdk";
  } else if (hasRemoteService) {
    activeBackend = "remote-build-service";
  } else if (hasGithubRunner) {
    activeBackend = "github-actions";
  }

  return {
    canBuildApk: activeBackend !== "none",
    activeBackend,
    hasJava,
    hasGradle,
    hasAndroidSdk,
    hasRemoteService,
    hasGithubRunner,
  };
}

export function sanitizeArchiveEntryPath(rawPath: string): string | null {
  const normalized = String(rawPath || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .trim();
  if (!normalized || normalized.endsWith("/")) return null;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((p) => p === "." || p === ".." || p.includes("\0"))) {
    return null;
  }
  return parts.join("/");
}

function isReadableTextEntry(entryPath: string): boolean {
  const lower = entryPath.toLowerCase();
  const base = lower.split("/").pop() || lower;
  if (base === "gradlew" || base === "dockerfile" || base === "makefile") {
    return true;
  }
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx === -1) return false;
  return TEXT_EXTENSIONS.has(base.slice(dotIdx));
}

export function inspectArchiveBuffer(
  buf: Buffer,
  archiveName = "archive.zip"
): InspectedArchiveResult {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new ApkBuildError(
      "File arsip kosong atau bukan format ZIP/APK yang valid.",
      400,
      "invalid_input"
    );
  }

  // Locate End of Central Directory (PK\x05\x06) searching backward up to 65KB
  const minOffset = Math.max(0, buf.length - 65558);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new ApkBuildError(
      "Header arsip ZIP/APK tidak valid.",
      400,
      "invalid_input"
    );
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset >= buf.length) {
    throw new ApkBuildError(
      "Struktur Central Directory arsip rusak.",
      400,
      "invalid_input"
    );
  }

  const entries: ArchiveFileEntry[] = [];
  let cursor = centralDirOffset;
  let totalExtractedChars = 0;
  const maxTotalChars = 42000;

  for (let i = 0; i < totalEntries && cursor + 46 <= eocdOffset; i++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;

    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const rawName = buf
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    const safePath = sanitizeArchiveEntryPath(rawName);
    if (!safePath) continue;

    const readableText =
      isReadableTextEntry(safePath) &&
      !safePath.includes("node_modules/") &&
      !safePath.includes(".git/") &&
      uncompressedSize <= 80_000;

    let content: string | undefined;
    if (
      readableText &&
      totalExtractedChars < maxTotalChars &&
      localHeaderOffset + 30 <= buf.length &&
      buf.readUInt32LE(localHeaderOffset) === 0x04034b50
    ) {
      const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd <= buf.length) {
        try {
          const slice = buf.subarray(dataStart, dataEnd);
          let rawData: Buffer | null = null;
          if (method === 0) {
            rawData = slice;
          } else if (method === 8) {
            rawData = zlib.inflateRawSync(slice);
          }
          if (rawData) {
            const text = rawData.toString("utf8");
            if (!text.includes("\0")) {
              const room = maxTotalChars - totalExtractedChars;
              content = text.slice(0, room);
              totalExtractedChars += content.length;
            }
          }
        } catch {
          // ignore unreadable/encrypted entry
        }
      }
    }

    entries.push({
      path: safePath,
      compressedSize,
      uncompressedSize,
      isText: Boolean(content),
      ...(content !== undefined ? { content } : {}),
    });
  }

  const entryPaths = new Set(entries.map((e) => e.path));
  const isApk =
    entryPaths.has("AndroidManifest.xml") &&
    (entryPaths.has("classes.dex") || entryPaths.has("resources.arsc"));
  const isAndroidProject =
    isApk ||
    entries.some(
      (e) =>
        e.path.endsWith("AndroidManifest.xml") ||
        e.path.endsWith("build.gradle") ||
        e.path.endsWith("build.gradle.kts")
    );

  const fileListPreview = entries
    .slice(0, 120)
    .map((e) => `- ${e.path} (${e.uncompressedSize} B)`)
    .join("\n");

  const codeBlocks = entries
    .filter((e) => typeof e.content === "string" && e.content.length > 0)
    .slice(0, 30)
    .map((e) => `--- FILE: ${e.path} ---\n${e.content}`)
    .join("\n\n");

  const summaryText = [
    `[Arsip diunggah: ${archiveName}]`,
    `Jenis: ${isApk ? "Android APK Binary" : isAndroidProject ? "Android Gradle Project" : "ZIP Source Archive"}`,
    `Total file: ${entries.length}`,
    `Struktur file:\n${fileListPreview}`,
    codeBlocks ? `\nIsi file sumber yang terbaca:\n${codeBlocks}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    archiveName,
    isApk,
    isAndroidProject,
    totalEntries: entries.length,
    entries,
    summaryText,
  };
}

export function extractSingleEntryFromZip(
  zipBuf: Buffer,
  matcher: (entryPath: string) => boolean
): Buffer | null {
  const minOffset = Math.max(0, zipBuf.length - 65558);
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= minOffset; i--) {
    if (
      zipBuf[i] === 0x50 &&
      zipBuf[i + 1] === 0x4b &&
      zipBuf[i + 2] === 0x05 &&
      zipBuf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let cursor = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries && cursor + 46 <= eocdOffset; i++) {
    if (zipBuf.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(cursor + 10);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);
    const rawName = zipBuf
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    const safePath = sanitizeArchiveEntryPath(rawName);
    if (!safePath || !matcher(safePath)) continue;

    if (
      localHeaderOffset + 30 <= zipBuf.length &&
      zipBuf.readUInt32LE(localHeaderOffset) === 0x04034b50
    ) {
      const lfhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
      const lfhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd <= zipBuf.length) {
        const slice = zipBuf.subarray(dataStart, dataEnd);
        if (method === 0) return slice;
        if (method === 8) return zlib.inflateRawSync(slice);
      }
    }
  }
  return null;
}

export function validateApkBuffer(buf: Buffer): string[] {
  if (!Buffer.isBuffer(buf) || buf.length < 4096) {
    throw new ApkBuildError(
      "File APK hasil build kosong atau terlalu kecil.",
      502,
      "invalid_apk"
    );
  }
  if (
    buf[0] !== 0x50 ||
    buf[1] !== 0x4b ||
    buf[2] !== 0x03 ||
    buf[3] !== 0x04
  ) {
    throw new ApkBuildError(
      "File hasil build bukan arsip APK yang valid.",
      502,
      "invalid_apk"
    );
  }

  const inspected = inspectArchiveBuffer(buf, "VNNEO_APP.apk");
  const entryPaths = inspected.entries.map((e) => e.path);
  const hasManifest = entryPaths.includes("AndroidManifest.xml");
  const hasDex = entryPaths.some((p) => /^classes\d*\.dex$/.test(p));

  if (!hasManifest || !hasDex) {
    throw new ApkBuildError(
      "Arsip hasil build tidak memiliki AndroidManifest.xml / classes.dex sehingga bukan APK Android siap instal.",
      502,
      "invalid_apk"
    );
  }

  return entryPaths.slice(0, 30);
}

export function createApkDownloadToken(
  artifactId: string,
  expiresAtMs: number
): string {
  const payload = `${artifactId}.${expiresAtMs}`;
  const sig = crypto
    .createHmac("sha256", SIGNING_SECRET)
    .update(payload)
    .digest("hex");
  return `${expiresAtMs}.${sig}`;
}

export function verifyApkDownloadToken(
  artifactId: string,
  token: string
): boolean {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return false;
  const expiresAt = Number(parts[0]);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = createApkDownloadToken(artifactId, expiresAt);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, "utf8"),
      Buffer.from(token, "utf8")
    );
  } catch {
    return false;
  }
}

export function resolveArtifactFilePath(artifactId: string): string | null {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(artifactId)) return null;
  const baseDir = path.resolve(ARTIFACT_DIR);
  const resolved = path.resolve(baseDir, `${artifactId}.apk`);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

async function saveValidatedApkArtifact(
  apkBuffer: Buffer,
  appName: string,
  packageName: string,
  backend: string
): Promise<ApkBuildOutcome> {
  const verifiedEntries = validateApkBuffer(apkBuffer);
  await fsp.mkdir(ARTIFACT_DIR, { recursive: true });
  const artifactId = `apk_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
  const destPath = path.resolve(ARTIFACT_DIR, `${artifactId}.apk`);
  if (!destPath.startsWith(path.resolve(ARTIFACT_DIR) + path.sep)) {
    throw new ApkBuildError("Path artefak tidak valid.", 500, "invalid_apk");
  }
  await fsp.writeFile(destPath, apkBuffer);

  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  const token = createApkDownloadToken(artifactId, expiresAt);

  return {
    artifactId,
    filename: "VNNEO_APP.apk",
    mimeType: "application/vnd.android.package-archive",
    sizeBytes: apkBuffer.length,
    downloadPath: `/api/apk/download/${artifactId}/VNNEO_APP.apk?token=${encodeURIComponent(token)}`,
    packageName,
    appName,
    backend,
    verifiedEntries,
  };
}

function findBuiltApkInProject(rootDir: string): string | null {
  const candidates = [
    path.join(rootDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk"),
    path.join(rootDir, "app", "build", "outputs", "apk", "release", "app-release.apk"),
    path.join(rootDir, "build", "outputs", "apk", "debug", "app-debug.apk"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function buildWithLocalAndroidSdk(
  files: ApkBuildInputFile[],
  appName: string,
  packageName: string
): Promise<ApkBuildOutcome> {
  const buildId = `build_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const baseWork = path.resolve(BUILD_WORK_DIR);
  const projectDir = path.resolve(baseWork, buildId);
  if (!projectDir.startsWith(baseWork + path.sep)) {
    throw new ApkBuildError("Directory build tidak valid.", 500, "invalid_input");
  }

  await fsp.mkdir(projectDir, { recursive: true });
  try {
    for (const f of files) {
      const safeRel = sanitizeArchiveEntryPath(f.path);
      if (!safeRel) continue;
      const dest = path.resolve(projectDir, safeRel);
      if (!dest.startsWith(projectDir + path.sep)) {
        throw new ApkBuildError(
          `Path file proyek tidak aman: ${f.path}`,
          400,
          "invalid_input"
        );
      }
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, f.content, "utf8");
    }

    const sdkPath =
      process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || "";
    if (sdkPath) {
      await fsp.writeFile(
        path.join(projectDir, "local.properties"),
        `sdk.dir=${sdkPath.replace(/\\/g, "\\\\")}\n`,
        "utf8"
      );
    }

    const gradlewPath = path.join(projectDir, "gradlew");
    let cmd = "gradle";
    if (fs.existsSync(gradlewPath)) {
      await fsp.chmod(gradlewPath, 0o755);
      cmd = gradlewPath;
    }

    try {
      await execFileAsync(cmd, ["assembleDebug", "--no-daemon"], {
        cwd: projectDir,
        timeout: 180_000,
        maxBuffer: 4 * 1024 * 1024,
      });
    } catch (err: unknown) {
      const execErr = err as { stderr?: string; stdout?: string; message?: string };
      const logs = `${execErr.stderr || ""}\n${execErr.stdout || ""}`
        .trim()
        .slice(-2000);
      throw new ApkBuildError(
        "Kompilasi Gradle Android gagal.",
        500,
        "compile_error",
        logs || execErr.message
      );
    }

    const apkPath = findBuiltApkInProject(projectDir);
    if (!apkPath) {
      throw new ApkBuildError(
        "Gradle selesai tetapi file app-debug.apk tidak ditemukan pada output build.",
        500,
        "invalid_apk"
      );
    }

    const apkBuffer = await fsp.readFile(apkPath);
    return await saveValidatedApkArtifact(
      apkBuffer,
      appName,
      packageName,
      "local-android-sdk"
    );
  } finally {
    await fsp.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function buildWithRemoteService(
  files: ApkBuildInputFile[],
  appName: string,
  packageName: string
): Promise<ApkBuildOutcome> {
  const url = process.env.ANDROID_BUILD_SERVICE_URL || "";
  if (!url || !isAllowedBuildServiceUrl(url)) {
    throw new ApkBuildError(
      "URL layanan build Android tidak valid.",
      503,
      "toolchain_unavailable"
    );
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (process.env.ANDROID_BUILD_SERVICE_KEY) {
    headers.Authorization = `Bearer ${process.env.ANDROID_BUILD_SERVICE_KEY}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 240_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        appName,
        packageName,
        buildType: "debug",
        files: files.map((f) => ({ path: f.path, content: f.content })),
      }),
      signal: controller.signal,
    });

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const rawBuf = Buffer.from(await res.arrayBuffer());

    if (!res.ok) {
      const txt = rawBuf.toString("utf8").slice(0, 1200);
      throw new ApkBuildError(
        `Layanan build Android mengembalikan error HTTP ${res.status}.`,
        res.status >= 400 && res.status < 600 ? res.status : 502,
        "compile_error",
        txt
      );
    }

    let apkBuf: Buffer;
    if (contentType.includes("application/json")) {
      const json = JSON.parse(rawBuf.toString("utf8")) as {
        apkBase64?: string;
        error?: string;
        logs?: string;
      };
      if (json.error || !json.apkBase64) {
        throw new ApkBuildError(
          json.error || "Layanan build tidak mengembalikan biner APK.",
          502,
          "compile_error",
          json.logs
        );
      }
      apkBuf = Buffer.from(json.apkBase64, "base64");
    } else {
      apkBuf = rawBuf;
    }

    return await saveValidatedApkArtifact(
      apkBuf,
      appName,
      packageName,
      "remote-build-service"
    );
  } finally {
    clearTimeout(timer);
  }
}

async function buildWithGithubActions(
  files: ApkBuildInputFile[],
  appName: string,
  packageName: string
): Promise<ApkBuildOutcome> {
  const token = process.env.GITHUB_BUILD_TOKEN || "";
  const repo = process.env.GITHUB_BUILD_REPO || "";
  const baseHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "vnneo-android-builder",
    "Content-Type": "application/json",
  };

  const ghFetch = async (endpoint: string, init?: RequestInit) => {
    const res = await fetch(`https://api.github.com${endpoint}`, {
      ...init,
      headers: { ...baseHeaders, ...(init?.headers || {}) },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ApkBuildError(
        `GitHub Actions APK runner gagal (HTTP ${res.status}).`,
        502,
        "remote_error",
        text.slice(0, 800)
      );
    }
    return res;
  };

  // Get default branch head SHA
  const repoRes = await ghFetch(`/repos/${repo}`);
  const repoData = (await repoRes.json()) as { default_branch: string };
  const refRes = await ghFetch(
    `/repos/${repo}/git/ref/heads/${encodeURIComponent(repoData.default_branch)}`
  );
  const refData = (await refRes.json()) as { object: { sha: string } };
  const baseSha = refData.object.sha;

  const branchName = `vnneo-apk-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  await ghFetch(`/repos/${repo}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: baseSha }),
  });

  try {
    const workflowYaml = `name: VN NEO Build APK
on:
  push:
    branches: ["${branchName}"]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"
      - uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: "8.7"
      - name: Build Debug APK
        run: gradle assembleDebug --no-daemon
      - name: Rename Output APK
        run: cp app/build/outputs/apk/debug/app-debug.apk VNNEO_APP.apk
      - uses: actions/upload-artifact@v4
        with:
          name: VNNEO_APP
          path: VNNEO_APP.apk
`;

    const allFiles: ApkBuildInputFile[] = [
      ...files.filter(
        (f) => f.path !== ".github/workflows/vnneo-build-apk.yml"
      ),
      {
        path: ".github/workflows/vnneo-build-apk.yml",
        content: workflowYaml,
      },
    ];

    // Create blobs & tree atomically in 1 commit
    const treeItems = [];
    for (const f of allFiles) {
      const safeRel = sanitizeArchiveEntryPath(f.path);
      if (!safeRel) continue;
      const blobRes = await ghFetch(`/repos/${repo}/git/blobs`, {
        method: "POST",
        body: JSON.stringify({ content: f.content, encoding: "utf-8" }),
      });
      const blobData = (await blobRes.json()) as { sha: string };
      treeItems.push({
        path: safeRel,
        mode: "100644",
        type: "blob",
        sha: blobData.sha,
      });
    }

    const treeRes = await ghFetch(`/repos/${repo}/git/trees`, {
      method: "POST",
      body: JSON.stringify({ tree: treeItems }),
    });
    const treeData = (await treeRes.json()) as { sha: string };

    const commitRes = await ghFetch(`/repos/${repo}/git/commits`, {
      method: "POST",
      body: JSON.stringify({
        message: `VN NEO APK Build: ${appName}`,
        tree: treeData.sha,
        parents: [baseSha],
      }),
    });
    const commitData = (await commitRes.json()) as { sha: string };

    await ghFetch(
      `/repos/${repo}/git/refs/heads/${encodeURIComponent(branchName)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ sha: commitData.sha, force: true }),
      }
    );

    // Poll workflow run up to 240s
    const deadline = Date.now() + 240_000;
    let runId: number | null = null;
    let conclusion: string | null = null;

    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 4000));
      const runsRes = await ghFetch(
        `/repos/${repo}/actions/runs?branch=${encodeURIComponent(branchName)}&per_page=5`
      );
      const runsJson = (await runsRes.json()) as {
        workflow_runs?: Array<{
          id: number;
          status: string;
          conclusion: string | null;
        }>;
      };
      const latest = runsJson.workflow_runs?.[0];
      if (!latest) continue;
      runId = latest.id;
      if (latest.status === "completed") {
        conclusion = latest.conclusion;
        break;
      }
    }

    if (!runId || conclusion !== "success") {
      throw new ApkBuildError(
        conclusion
          ? `Build APK di GitHub Actions selesai dengan status: ${conclusion}.`
          : "Timeout menunggu proses build APK selesai.",
        502,
        conclusion ? "compile_error" : "timeout"
      );
    }

    const artRes = await ghFetch(`/repos/${repo}/actions/runs/${runId}/artifacts`);
    const artJson = (await artRes.json()) as {
      artifacts?: Array<{ id: number; name: string; archive_download_url: string }>;
    };
    const apkArt = artJson.artifacts?.[0];
    if (!apkArt) {
      throw new ApkBuildError(
        "Artefak APK tidak ditemukan pada hasil build GitHub Actions.",
        502,
        "invalid_apk"
      );
    }

    const zipRes = await fetch(apkArt.archive_download_url, {
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "vnneo-android-builder" },
    });
    if (!zipRes.ok) {
      throw new ApkBuildError(
        `Gagal mengunduh artefak APK dari GitHub Actions (${zipRes.status}).`,
        502,
        "remote_error"
      );
    }

    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    const apkBytes = extractSingleEntryFromZip(zipBuf, (p) =>
      p.toLowerCase().endsWith(".apk")
    );
    if (!apkBytes) {
      throw new ApkBuildError(
        "File .apk tidak ditemukan di dalam artefak build.",
        502,
        "invalid_apk"
      );
    }

    return await saveValidatedApkArtifact(
      apkBytes,
      appName,
      packageName,
      "github-actions"
    );
  } finally {
    await fetch(
      `https://api.github.com/repos/${repo}/git/refs/heads/${encodeURIComponent(branchName)}`,
      {
        method: "DELETE",
        headers: baseHeaders,
      }
    ).catch(() => {});
  }
}

export async function buildAndroidApk(params: {
  appName?: string;
  packageName?: string;
  files: ApkBuildInputFile[];
}): Promise<ApkBuildOutcome> {
  if (!Array.isArray(params.files) || params.files.length === 0) {
    throw new ApkBuildError(
      "Daftar file proyek Android tidak boleh kosong.",
      400,
      "invalid_input"
    );
  }

  const appName =
    String(params.appName || "VN NEO App")
      .replace(/[^\w\s-]/g, "")
      .trim() || "VN NEO App";
  const packageName =
    String(params.packageName || "com.vnneo.app")
      .replace(/[^a-zA-Z0-9_.]/g, "")
      .trim() || "com.vnneo.app";

  const caps = getAndroidBuildCapabilities();
  if (!caps.canBuildApk) {
    throw new ApkBuildError(
      "Server saat ini belum memiliki Android SDK/Gradle ataupun layanan build Android eksternal (ANDROID_BUILD_SERVICE_URL atau GITHUB_BUILD_TOKEN + GITHUB_BUILD_REPO) untuk mengompilasi proyek menjadi file VNNEO_APP.apk siap instal. Silakan konfigurasikan salah satu runner build Android tersebut di Environment Secrets server.",
      503,
      "toolchain_unavailable"
    );
  }

  if (caps.activeBackend === "local-android-sdk") {
    return await buildWithLocalAndroidSdk(params.files, appName, packageName);
  }
  if (caps.activeBackend === "remote-build-service") {
    return await buildWithRemoteService(params.files, appName, packageName);
  }
  return await buildWithGithubActions(params.files, appName, packageName);
}
