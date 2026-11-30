import { GoogleGenAI, Type } from "@google/genai";

export type ImageMode = "generate" | "edit";

export type ImageAspectRatio = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";

export interface ReferenceImageInput {
  dataUrl: string;
  mimeType: string;
  base64: string;
  width: number;
  height: number;
}

export interface NormalizedImageRequest {
  mode: ImageMode;
  rawPrompt: string;
  compiledPrompt: string;
  negativePrompt: string;
  aspectRatio: ImageAspectRatio;
  width: number;
  height: number;
  strength: number;
  referenceImage?: ReferenceImageInput;
}

export interface ValidatedImageOutput {
  buffer: Buffer;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  width: number;
  height: number;
  sizeBytes: number;
  dataUrl: string;
}

export type ProviderErrorCategory =
  | "quota_exhausted"
  | "rate_limited"
  | "auth_error"
  | "model_loading"
  | "upstream_error"
  | "timeout"
  | "invalid_input"
  | "invalid_image"
  | "not_configured"
  | "unsupported_mode";

export interface ProviderErrorInfo {
  category: ProviderErrorCategory;
  statusCode: number;
  retryable: boolean;
  retryAfterMs?: number;
  message: string;
}

export interface ProviderAttemptLog {
  providerId: string;
  providerName: string;
  modelId: string;
  statusCode: number;
  category: ProviderErrorCategory;
  retriesUsed: number;
  message: string;
}

export interface ImageEngineResult {
  image: ValidatedImageOutput;
  providerId: string;
  providerName: string;
  modelId: string;
  compiledPrompt: string;
  mode: ImageMode;
  aspectRatio: ImageAspectRatio;
  watermarkFree: boolean;
  attempts: ProviderAttemptLog[];
}

export class ImageEngineError extends Error {
  statusCode: number;
  category: ProviderErrorCategory;
  attempts: ProviderAttemptLog[];

  constructor(
    message: string,
    statusCode: number,
    category: ProviderErrorCategory,
    attempts: ProviderAttemptLog[] = []
  ) {
    super(message);
    this.name = "ImageEngineError";
    this.statusCode = statusCode;
    this.category = category;
    this.attempts = attempts;
  }
}

export interface ImageProviderSpec {
  id: string;
  name: string;
  endpoint: string;
  editEndpoint?: string;
  modelId: string;
  editModelId?: string;
  officialFreeTier: boolean;
  watermarkFree: boolean;
  supportsGeneration: boolean;
  supportsEditing: boolean;
  timeoutMs: number;
  maxRetries: number;
  isConfigured: () => boolean;
  authenticate: () => Record<string, string>;
  buildRequest: (req: NormalizedImageRequest) => {
    url: string;
    headers: Record<string, string>;
    body: string;
    modelUsed: string;
  };
  parseResponse: (
    res: Response,
    rawBytes: Buffer,
    signal: AbortSignal
  ) => Promise<{ imageBytes: Buffer; declaredMime?: string }>;
  classifyError: (
    status: number,
    bodyText: string,
    retryAfterHeader?: string | null
  ) => ProviderErrorInfo;
}

const ASPECT_DIMENSIONS: Record<
  ImageAspectRatio,
  { width: number; height: number }
> = {
  "1:1": { width: 1024, height: 1024 },
  "16:9": { width: 1280, height: 720 },
  "9:16": { width: 720, height: 1280 },
  "4:3": { width: 1152, height: 864 },
  "3:4": { width: 864, height: 1152 },
};

export function normalizeAspectRatio(raw?: string): ImageAspectRatio {
  if (
    raw === "16:9" ||
    raw === "9:16" ||
    raw === "4:3" ||
    raw === "3:4" ||
    raw === "1:1"
  ) {
    return raw;
  }
  return "1:1";
}

function clampDimMultipleOf8(n: number, min = 512, max = 1024): number {
  const clamped = Math.max(min, Math.min(max, n));
  return Math.max(min, Math.round(clamped / 8) * 8);
}

const HORDE_ASPECT_DIMENSIONS: Record<
  ImageAspectRatio,
  { width: number; height: number }
> = {
  "1:1": { width: 768, height: 768 },
  "16:9": { width: 896, height: 512 },
  "9:16": { width: 512, height: 896 },
  "4:3": { width: 768, height: 576 },
  "3:4": { width: 576, height: 768 },
};

function clampDimMultipleOf64(n: number, min = 512, max = 768): number {
  const clamped = Math.max(min, Math.min(max, n));
  return Math.max(min, Math.round(clamped / 64) * 64);
}

export function parseImageDimensions(
  buf: Buffer
): {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  width: number;
  height: number;
} | null {
  if (!buf || buf.length < 32) return null;

  // Reject disguised text / JSON / HTML / XML payloads immediately
  const headText = buf.subarray(0, 64).toString("utf8").trimStart().toLowerCase();
  if (
    headText.startsWith("{") ||
    headText.startsWith("[") ||
    headText.startsWith("<!doctype") ||
    headText.startsWith("<html") ||
    headText.startsWith("<xml") ||
    headText.startsWith("<svg") ||
    headText.startsWith("error")
  ) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR at bytes 16..23
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) {
      return { mimeType: "image/png", width, height };
    }
    return null;
  }

  // JPEG: FF D8 FF ... scan SOF markers
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00) continue;
      if (marker >= 0xd0 && marker <= 0xd7) continue;
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 7 <= buf.length) {
          const height = buf.readUInt16BE(offset + 3);
          const width = buf.readUInt16BE(offset + 5);
          if (width > 0 && height > 0) {
            return { mimeType: "image/jpeg", width, height };
          }
        }
        return null;
      }
      offset += segLen;
    }
    // Valid JPEG SOI header even if SOF missing in truncated scan
    return { mimeType: "image/jpeg", width: 0, height: 0 };
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    const chunk = buf.subarray(12, 16).toString("ascii");
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { mimeType: "image/webp", width, height };
    }
    if (chunk === "VP8L" && buf.length >= 25) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { mimeType: "image/webp", width, height };
    }
    if (chunk === "VP8 " && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { mimeType: "image/webp", width, height };
    }
    return { mimeType: "image/webp", width: 0, height: 0 };
  }

  // GIF: GIF87a / GIF89a
  if (
    buf.length >= 10 &&
    (buf.subarray(0, 6).toString("ascii") === "GIF87a" ||
      buf.subarray(0, 6).toString("ascii") === "GIF89a")
  ) {
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    if (width > 0 && height > 0) {
      return { mimeType: "image/gif", width, height };
    }
  }

  return null;
}

export function validateImageBuffer(
  buf: Buffer,
  minSizeBytes = 256,
  minDimension = 32
): ValidatedImageOutput {
  if (!Buffer.isBuffer(buf) || buf.length < minSizeBytes) {
    throw new ImageEngineError(
      "File gambar hasil dari server kosong atau terlalu kecil.",
      502,
      "invalid_image"
    );
  }

  const parsed = parseImageDimensions(buf);
  if (!parsed) {
    throw new ImageEngineError(
      "Respons server bukan format gambar valid (PNG/JPEG/WebP).",
      502,
      "invalid_image"
    );
  }

  if (parsed.width > 0 && parsed.height > 0) {
    if (parsed.width < minDimension || parsed.height < minDimension) {
      throw new ImageEngineError(
        `Resolusi gambar terlalu kecil (${parsed.width}x${parsed.height}).`,
        502,
        "invalid_image"
      );
    }
  }

  const base64 = buf.toString("base64");
  return {
    buffer: buf,
    mimeType: parsed.mimeType,
    width: parsed.width,
    height: parsed.height,
    sizeBytes: buf.length,
    dataUrl: `data:${parsed.mimeType};base64,${base64}`,
  };
}

export function parseReferenceImage(
  rawImage: string,
  declaredMime?: string
): ReferenceImageInput {
  const trimmed = String(rawImage || "").trim();
  if (!trimmed) {
    throw new ImageEngineError(
      "Gambar referensi tidak boleh kosong.",
      400,
      "invalid_input"
    );
  }

  let base64 = trimmed;
  let mimeType = declaredMime || "image/png";
  const dataUrlMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(
    trimmed
  );
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    base64 = dataUrlMatch[2].replace(/\s+/g, "");
  }

  if (base64.length > 14_000_000) {
    throw new ImageEngineError(
      "Ukuran gambar referensi terlalu besar (maksimal 10 MB).",
      400,
      "invalid_input"
    );
  }

  const buf = Buffer.from(base64, "base64");
  const validated = validateImageBuffer(buf, 128, 16);

  return {
    dataUrl: `data:${validated.mimeType || mimeType};base64,${buf.toString("base64")}`,
    mimeType: validated.mimeType,
    base64: buf.toString("base64"),
    width: validated.width,
    height: validated.height,
  };
}

function parseRetryAfterHeaderMs(header?: string | null): number | undefined {
  if (!header) return undefined;
  const numeric = Number(header.trim());
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.min(Math.max(numeric * 1000, 1000), 12000);
  }
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) return Math.min(diff, 12000);
  }
  return undefined;
}

function defaultClassifyHttpError(
  providerName: string,
  status: number,
  bodyText: string,
  retryAfterHeader?: string | null
): ProviderErrorInfo {
  const lower = bodyText.toLowerCase();
  const retryAfterMs = parseRetryAfterHeaderMs(retryAfterHeader);

  if (status === 401 || status === 403) {
    return {
      category: "auth_error",
      statusCode: status,
      retryable: false,
      message: `Kredensial ${providerName} ditolak atau tidak memiliki izin (${status}).`,
    };
  }

  if (status === 402 || /quota|credit|billing|insufficient|balance|limit exceeded/i.test(lower)) {
    return {
      category: "quota_exhausted",
      statusCode: status === 402 ? 429 : status,
      retryable: false,
      message: `Kuota resmi ${providerName} habis atau mencapai batas penggunaan.`,
    };
  }

  if (status === 429) {
    return {
      category: "rate_limited",
      statusCode: 429,
      retryable: true,
      retryAfterMs: retryAfterMs ?? 2500,
      message: `Batas permintaan (429) pada ${providerName}.`,
    };
  }

  if (status === 503 && /loading|warming|starting/i.test(lower)) {
    let estimatedMs = 4000;
    try {
      const parsed = JSON.parse(bodyText) as { estimated_time?: number };
      if (typeof parsed.estimated_time === "number" && parsed.estimated_time > 0) {
        estimatedMs = Math.min(Math.max(parsed.estimated_time * 1000, 1500), 10000);
      }
    } catch {
      // ignore json parse
    }
    return {
      category: "model_loading",
      statusCode: 503,
      retryable: true,
      retryAfterMs: retryAfterMs ?? estimatedMs,
      message: `Model ${providerName} sedang bersiap (503 loading).`,
    };
  }

  if (status === 500 || status === 502 || status === 503 || status === 504 || status === 408) {
    return {
      category: "upstream_error",
      statusCode: status,
      retryable: true,
      retryAfterMs,
      message: `Server ${providerName} mengalami gangguan sementara (HTTP ${status}).`,
    };
  }

  return {
    category: "invalid_input",
    statusCode: status || 500,
    retryable: false,
    message: bodyText.slice(0, 260) || `${providerName} mengembalikan HTTP ${status}.`,
  };
}

function isAllowedRemoteImageUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function redactImageSecrets(text: string): string {
  return String(text || "")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]")
    .replace(/Bearer\s+[0-9A-Za-z._-]{12,}/gi, "Bearer [REDACTED]");
}

function decodeBase64Payload(raw: string): Buffer {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, "")
    .replace(/\s+/g, "");
  return Buffer.from(cleaned, "base64");
}

function parseProviderJsonSafely<T>(
  rawBytes: Buffer,
  providerName: string,
  contentType: string
): T {
  const text = rawBytes.toString("utf8").trim();
  if (!text) {
    throw new ImageEngineError(
      `${providerName} mengembalikan respons kosong (HTTP 200).`,
      502,
      "invalid_image"
    );
  }
  const lower = text.toLowerCase();
  if (
    contentType.includes("text/html") ||
    lower.startsWith("<!doctype") ||
    lower.startsWith("<html")
  ) {
    throw new ImageEngineError(
      `${providerName} mengembalikan halaman HTML bukan data gambar (HTTP 200).`,
      502,
      "invalid_image"
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ImageEngineError(
      `Respons JSON dari ${providerName} tidak lengkap atau tidak valid (Content-Type: ${contentType || "unknown"}).`,
      502,
      "invalid_image"
    );
  }
}

function assertNotTextOrHtmlOnImageResponse(
  rawBytes: Buffer,
  providerName: string,
  contentType: string
) {
  if (!rawBytes || rawBytes.length === 0) {
    throw new ImageEngineError(
      `${providerName} mengembalikan file gambar kosong.`,
      502,
      "invalid_image"
    );
  }
  const head = rawBytes.subarray(0, 64).toString("utf8").trimStart().toLowerCase();
  if (
    contentType.includes("text/html") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html")
  ) {
    throw new ImageEngineError(
      `${providerName} mengembalikan HTML alih-alih file gambar (Content-Type: ${contentType || "unknown"}).`,
      502,
      "invalid_image"
    );
  }
  if (head.startsWith("{") || head.startsWith("[")) {
    throw new ImageEngineError(
      `${providerName} mengembalikan JSON mentah tanpa Content-Type JSON alih-alih gambar.`,
      502,
      "invalid_image"
    );
  }
}

function createProviderRegistry(): ImageProviderSpec[] {
  // 1. Cloudflare Workers AI (Official Free Daily Neurons Tier, No Watermark)
  const cfProvider: ImageProviderSpec = {
    id: "cloudflare-workers-ai",
    name: "Cloudflare Workers AI",
    endpoint:
      process.env.CF_IMAGE_ENDPOINT ||
      `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || ""}/ai/run/${process.env.CF_IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell"}`,
    editEndpoint:
      process.env.CF_IMAGE_EDIT_ENDPOINT ||
      `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || ""}/ai/run/${process.env.CF_IMAGE_EDIT_MODEL || "@cf/runwayml/stable-diffusion-v1-5-img2img"}`,
    modelId: process.env.CF_IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell",
    editModelId:
      process.env.CF_IMAGE_EDIT_MODEL ||
      "@cf/runwayml/stable-diffusion-v1-5-img2img",
    officialFreeTier: true,
    watermarkFree: true,
    supportsGeneration: true,
    supportsEditing: true,
    timeoutMs: 45_000,
    maxRetries: 2,
    isConfigured: () =>
      Boolean(
        (process.env.CF_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID) &&
          (process.env.CF_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN)
      ),
    authenticate: () => ({
      Authorization: `Bearer ${process.env.CF_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN || ""}`,
      "Content-Type": "application/json",
    }),
    buildRequest: (req) => {
      const accountId =
        process.env.CF_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || "";
      if (req.mode === "edit" && req.referenceImage) {
        const modelUsed =
          process.env.CF_IMAGE_EDIT_MODEL ||
          "@cf/runwayml/stable-diffusion-v1-5-img2img";
        const url =
          process.env.CF_IMAGE_EDIT_ENDPOINT ||
          `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelUsed}`;
        const width = clampDimMultipleOf8(
          req.referenceImage.width || req.width,
          512,
          1024
        );
        const height = clampDimMultipleOf8(
          req.referenceImage.height || req.height,
          512,
          1024
        );
        return {
          url,
          modelUsed,
          headers: cfProvider.authenticate(),
          body: JSON.stringify({
            prompt: req.compiledPrompt.slice(0, 2000),
            negative_prompt: req.negativePrompt.slice(0, 1000),
            image_b64: req.referenceImage.base64,
            strength: req.strength,
            num_steps: 20,
            guidance: 7.5,
            width,
            height,
          }),
        };
      }

      const modelUsed =
        process.env.CF_IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell";
      const url =
        process.env.CF_IMAGE_ENDPOINT ||
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelUsed}`;
      return {
        url,
        modelUsed,
        headers: cfProvider.authenticate(),
        body: JSON.stringify({
          prompt: req.compiledPrompt.slice(0, 2048),
          steps: 6,
          seed: Math.floor(Math.random() * 2147483647),
        }),
      };
    },
    parseResponse: async (res, rawBytes) => {
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (
        contentType.includes("application/json") ||
        rawBytes.subarray(0, 16).toString("utf8").trimStart().startsWith("{")
      ) {
        const json = parseProviderJsonSafely<{
          success?: boolean;
          errors?: Array<{ message?: string }>;
          result?: { image?: string };
        }>(rawBytes, "Cloudflare Workers AI", contentType);
        if (json.success === false) {
          throw new ImageEngineError(
            json.errors?.[0]?.message || "Cloudflare AI menolak permintaan gambar.",
            502,
            "upstream_error"
          );
        }
        const b64 = json.result?.image;
        if (!b64) {
          throw new ImageEngineError(
            "Cloudflare AI tidak mengembalikan data gambar.",
            502,
            "invalid_image"
          );
        }
        return { imageBytes: decodeBase64Payload(b64) };
      }
      assertNotTextOrHtmlOnImageResponse(
        rawBytes,
        "Cloudflare Workers AI",
        contentType
      );
      return { imageBytes: rawBytes, declaredMime: contentType };
    },
    classifyError: (status, bodyText, retryAfter) =>
      defaultClassifyHttpError(
        "Cloudflare Workers AI",
        status,
        bodyText,
        retryAfter
      ),
  };

  // 2. Hugging Face Official Serverless Router (Free Monthly Credits Tier, No Watermark)
  const hfProvider: ImageProviderSpec = {
    id: "huggingface-router",
    name: "Hugging Face Inference",
    endpoint: `https://router.huggingface.co/hf-inference/models/${process.env.HF_IMAGE_MODEL || "black-forest-labs/FLUX.1-dev"}`,
    editEndpoint: `https://router.huggingface.co/hf-inference/models/${process.env.HF_IMAGE_EDIT_MODEL || "black-forest-labs/FLUX.1-Kontext-dev"}`,
    modelId: process.env.HF_IMAGE_MODEL || "black-forest-labs/FLUX.1-dev",
    editModelId:
      process.env.HF_IMAGE_EDIT_MODEL || "black-forest-labs/FLUX.1-Kontext-dev",
    officialFreeTier: true,
    watermarkFree: true,
    supportsGeneration: true,
    supportsEditing: true,
    timeoutMs: 60_000,
    maxRetries: 2,
    isConfigured: () =>
      Boolean(
        process.env.HF_API_TOKEN ||
          process.env.HF_TOKEN ||
          process.env.HUGGINGFACE_API_KEY
      ),
    authenticate: () => ({
      Authorization: `Bearer ${
        process.env.HF_API_TOKEN ||
        process.env.HF_TOKEN ||
        process.env.HUGGINGFACE_API_KEY ||
        ""
      }`,
      "Content-Type": "application/json",
      Accept: "image/png,image/jpeg,image/webp,application/json",
    }),
    buildRequest: (req) => {
      if (req.mode === "edit" && req.referenceImage) {
        const modelUsed =
          process.env.HF_IMAGE_EDIT_MODEL ||
          "black-forest-labs/FLUX.1-Kontext-dev";
        return {
          url: `https://router.huggingface.co/hf-inference/models/${modelUsed}`,
          modelUsed,
          headers: hfProvider.authenticate(),
          body: JSON.stringify({
            inputs: req.compiledPrompt,
            image: req.referenceImage.base64,
            parameters: {
              negative_prompt: req.negativePrompt,
              guidance_scale: 3.5,
              num_inference_steps: 28,
            },
          }),
        };
      }

      const modelUsed =
        process.env.HF_IMAGE_MODEL || "black-forest-labs/FLUX.1-dev";
      return {
        url: `https://router.huggingface.co/hf-inference/models/${modelUsed}`,
        modelUsed,
        headers: hfProvider.authenticate(),
        body: JSON.stringify({
          inputs: req.compiledPrompt,
          parameters: {
            negative_prompt: req.negativePrompt,
            width: clampDimMultipleOf8(req.width, 512, 1280),
            height: clampDimMultipleOf8(req.height, 512, 1280),
            num_inference_steps: 28,
            guidance_scale: 3.5,
          },
        }),
      };
    },
    parseResponse: async (res, rawBytes) => {
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (
        contentType.includes("application/json") ||
        rawBytes.subarray(0, 16).toString("utf8").trimStart().startsWith("{")
      ) {
        const json = parseProviderJsonSafely<{
          error?: string;
          image?: string;
          images?: Array<string | { b64_json?: string }>;
        }>(rawBytes, "Hugging Face", contentType);
        if (json.error) {
          throw new ImageEngineError(
            json.error,
            502,
            "upstream_error"
          );
        }
        const b64 =
          json.image ||
          (typeof json.images?.[0] === "string"
            ? json.images[0]
            : json.images?.[0]?.b64_json);
        if (!b64) {
          throw new ImageEngineError(
            "Hugging Face tidak mengembalikan file gambar.",
            502,
            "invalid_image"
          );
        }
        return { imageBytes: decodeBase64Payload(b64) };
      }
      assertNotTextOrHtmlOnImageResponse(rawBytes, "Hugging Face", contentType);
      return { imageBytes: rawBytes, declaredMime: contentType };
    },
    classifyError: (status, bodyText, retryAfter) =>
      defaultClassifyHttpError("Hugging Face", status, bodyText, retryAfter),
  };

  // 3. Together AI (Official FLUX.1-schnell-Free & FLUX.1-kontext-pro, No Watermark)
  const togetherProvider: ImageProviderSpec = {
    id: "together-ai",
    name: "Together AI",
    endpoint: "https://api.together.ai/v1/images/generations",
    editEndpoint: "https://api.together.ai/v1/images/generations",
    modelId:
      process.env.TOGETHER_IMAGE_MODEL ||
      "black-forest-labs/FLUX.1-schnell-Free",
    editModelId:
      process.env.TOGETHER_IMAGE_EDIT_MODEL ||
      "black-forest-labs/FLUX.1-kontext-pro",
    officialFreeTier: true,
    watermarkFree: true,
    supportsGeneration: true,
    supportsEditing: true,
    timeoutMs: 45_000,
    maxRetries: 2,
    isConfigured: () => Boolean(process.env.TOGETHER_API_KEY),
    authenticate: () => ({
      Authorization: `Bearer ${process.env.TOGETHER_API_KEY || ""}`,
      "Content-Type": "application/json",
    }),
    buildRequest: (req) => {
      if (req.mode === "edit" && req.referenceImage) {
        const modelUsed =
          process.env.TOGETHER_IMAGE_EDIT_MODEL ||
          "black-forest-labs/FLUX.1-kontext-pro";
        return {
          url: "https://api.together.ai/v1/images/generations",
          modelUsed,
          headers: togetherProvider.authenticate(),
          body: JSON.stringify({
            model: modelUsed,
            prompt: req.compiledPrompt,
            negative_prompt: req.negativePrompt,
            image_url: req.referenceImage.dataUrl,
            width: clampDimMultipleOf8(
              req.referenceImage.width || req.width,
              512,
              1280
            ),
            height: clampDimMultipleOf8(
              req.referenceImage.height || req.height,
              512,
              1280
            ),
            n: 1,
            response_format: "base64",
          }),
        };
      }

      const modelUsed =
        process.env.TOGETHER_IMAGE_MODEL ||
        "black-forest-labs/FLUX.1-schnell-Free";
      return {
        url: "https://api.together.ai/v1/images/generations",
        modelUsed,
        headers: togetherProvider.authenticate(),
        body: JSON.stringify({
          model: modelUsed,
          prompt: req.compiledPrompt,
          negative_prompt: req.negativePrompt,
          steps: 4,
          width: clampDimMultipleOf8(req.width, 512, 1280),
          height: clampDimMultipleOf8(req.height, 512, 1280),
          n: 1,
          response_format: "base64",
        }),
      };
    },
    parseResponse: async (res, rawBytes, signal) => {
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (contentType.startsWith("image/")) {
        return { imageBytes: rawBytes, declaredMime: contentType };
      }
      const json = parseProviderJsonSafely<{
        error?: { message?: string };
        data?: Array<{ b64_json?: string; url?: string }>;
      }>(rawBytes, "Together AI", contentType);
      if (json.error?.message) {
        throw new ImageEngineError(json.error.message, 502, "upstream_error");
      }
      const first = json.data?.[0];
      if (first?.b64_json) {
        return { imageBytes: decodeBase64Payload(first.b64_json) };
      }
      if (first?.url && isAllowedRemoteImageUrl(first.url)) {
        const dl = await fetch(first.url, { signal });
        if (!dl.ok) {
          throw new ImageEngineError(
            `Gagal mengunduh gambar hasil dari Together (${dl.status}).`,
            502,
            "upstream_error"
          );
        }
        const dlMime = (dl.headers.get("content-type") || "").toLowerCase();
        const dlBuf = Buffer.from(await dl.arrayBuffer());
        assertNotTextOrHtmlOnImageResponse(dlBuf, "Together AI CDN", dlMime);
        return {
          imageBytes: dlBuf,
          declaredMime: dlMime || undefined,
        };
      }
      throw new ImageEngineError(
        "Together AI tidak mengembalikan data gambar yang valid.",
        502,
        "invalid_image"
      );
    },
    classifyError: (status, bodyText, retryAfter) =>
      defaultClassifyHttpError("Together AI", status, bodyText, retryAfter),
  };

  // 4. Custom OpenAI-compatible Image Endpoint (Optional Server Env)
  const customProvider: ImageProviderSpec = {
    id: "custom-image-provider",
    name: "Configured Image API",
    endpoint: process.env.IMAGE_PROVIDER_URL || "",
    editEndpoint:
      process.env.IMAGE_PROVIDER_EDIT_URL || process.env.IMAGE_PROVIDER_URL || "",
    modelId: process.env.IMAGE_PROVIDER_MODEL || "flux-1-dev",
    editModelId:
      process.env.IMAGE_PROVIDER_EDIT_MODEL ||
      process.env.IMAGE_PROVIDER_MODEL ||
      "flux-1-kontext",
    officialFreeTier: false,
    watermarkFree: true,
    supportsGeneration: true,
    supportsEditing: true,
    timeoutMs: 50_000,
    maxRetries: 2,
    isConfigured: () =>
      Boolean(
        process.env.IMAGE_PROVIDER_URL &&
          isAllowedRemoteImageUrl(process.env.IMAGE_PROVIDER_URL) &&
          process.env.IMAGE_PROVIDER_API_KEY
      ),
    authenticate: () => ({
      Authorization: `Bearer ${process.env.IMAGE_PROVIDER_API_KEY || ""}`,
      "Content-Type": "application/json",
    }),
    buildRequest: (req) => {
      const url =
        req.mode === "edit" && process.env.IMAGE_PROVIDER_EDIT_URL
          ? process.env.IMAGE_PROVIDER_EDIT_URL
          : process.env.IMAGE_PROVIDER_URL || "";
      const modelUsed =
        req.mode === "edit"
          ? customProvider.editModelId || customProvider.modelId
          : customProvider.modelId;

      return {
        url,
        modelUsed,
        headers: customProvider.authenticate(),
        body: JSON.stringify({
          model: modelUsed,
          prompt: req.compiledPrompt,
          negative_prompt: req.negativePrompt,
          width: req.width,
          height: req.height,
          response_format: "b64_json",
          ...(req.mode === "edit" && req.referenceImage
            ? {
                image: req.referenceImage.dataUrl,
                image_url: req.referenceImage.dataUrl,
                strength: req.strength,
              }
            : {}),
        }),
      };
    },
    parseResponse: async (res, rawBytes, signal) => {
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (contentType.startsWith("image/")) {
        assertNotTextOrHtmlOnImageResponse(
          rawBytes,
          "Configured Image API",
          contentType
        );
        return { imageBytes: rawBytes, declaredMime: contentType };
      }
      const json = parseProviderJsonSafely<{
        image?: string;
        data?: Array<{ b64_json?: string; url?: string }>;
      }>(rawBytes, "Configured Image API", contentType);
      if (json.image) {
        return { imageBytes: decodeBase64Payload(json.image) };
      }
      const first = json.data?.[0];
      if (first?.b64_json) {
        return { imageBytes: decodeBase64Payload(first.b64_json) };
      }
      if (first?.url && isAllowedRemoteImageUrl(first.url)) {
        const dl = await fetch(first.url, { signal });
        if (!dl.ok) {
          throw new ImageEngineError(
            `Gagal mengambil gambar dari provider kustom (${dl.status}).`,
            502,
            "upstream_error"
          );
        }
        const dlMime = (dl.headers.get("content-type") || "").toLowerCase();
        const dlBuf = Buffer.from(await dl.arrayBuffer());
        assertNotTextOrHtmlOnImageResponse(
          dlBuf,
          "Configured Image API CDN",
          dlMime
        );
        return {
          imageBytes: dlBuf,
          declaredMime: dlMime || undefined,
        };
      }
      throw new ImageEngineError(
        "Provider gambar kustom tidak mengembalikan payload gambar valid.",
        502,
        "invalid_image"
      );
    },
    classifyError: (status, bodyText, retryAfter) =>
      defaultClassifyHttpError(
        "Configured Image API",
        status,
        bodyText,
        retryAfter
      ),
  };

  // 2b. Hugging Face Fast Fallback (if primary HF model is busy/503/unavailable)
  const hfFallbackProvider: ImageProviderSpec = {
    id: "huggingface-router-fast",
    name: "Hugging Face Inference (Fast)",
    endpoint:
      "https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell",
    editEndpoint:
      "https://router.huggingface.co/hf-inference/models/Qwen/Qwen-Image-Edit",
    modelId: "black-forest-labs/FLUX.1-schnell",
    editModelId: "Qwen/Qwen-Image-Edit",
    officialFreeTier: true,
    watermarkFree: true,
    supportsGeneration: true,
    supportsEditing: true,
    timeoutMs: 45_000,
    maxRetries: 1,
    isConfigured: () => hfProvider.isConfigured(),
    authenticate: () => hfProvider.authenticate(),
    buildRequest: (req) => {
      if (req.mode === "edit" && req.referenceImage) {
        const modelUsed = "Qwen/Qwen-Image-Edit";
        return {
          url: `https://router.huggingface.co/hf-inference/models/${modelUsed}`,
          modelUsed,
          headers: hfProvider.authenticate(),
          body: JSON.stringify({
            inputs: req.compiledPrompt,
            image: req.referenceImage.base64,
            parameters: {
              negative_prompt: req.negativePrompt,
            },
          }),
        };
      }
      const modelUsed = "black-forest-labs/FLUX.1-schnell";
      return {
        url: `https://router.huggingface.co/hf-inference/models/${modelUsed}`,
        modelUsed,
        headers: hfProvider.authenticate(),
        body: JSON.stringify({
          inputs: req.compiledPrompt,
          parameters: {
            width: clampDimMultipleOf8(req.width, 512, 1024),
            height: clampDimMultipleOf8(req.height, 512, 1024),
            num_inference_steps: 4,
          },
        }),
      };
    },
    parseResponse: hfProvider.parseResponse,
    classifyError: hfProvider.classifyError,
  };

  // 5. AI Horde (Official Open Community GPU Cluster — Free Tier & Anonymous Ready, Zero Watermark)
  const aiHordeProvider: ImageProviderSpec = {
    id: "ai-horde",
    name: "VN NEO Free Cluster (AI Horde)",
    endpoint: "https://aihorde.net/api/v2/generate/async",
    editEndpoint: "https://aihorde.net/api/v2/generate/async",
    modelId: process.env.AI_HORDE_MODEL || "Juggernaut XL",
    editModelId: process.env.AI_HORDE_EDIT_MODEL || "SDXL 1.0",
    officialFreeTier: true,
    watermarkFree: true,
    supportsGeneration: true,
    supportsEditing: true,
    timeoutMs: 90_000,
    maxRetries: 1,
    isConfigured: () => process.env.AI_HORDE_ENABLED !== "false",
    authenticate: () => ({
      apikey: process.env.AI_HORDE_API_KEY?.trim() || "0000000000",
      "Client-Agent": "VNNEO:2.0:app",
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    buildRequest: (req) => {
      const negativeClean = req.negativePrompt.slice(0, 400);
      const combinedPrompt = negativeClean
        ? `${req.compiledPrompt.slice(0, 900)} ### ${negativeClean}`
        : req.compiledPrompt.slice(0, 900);

      if (req.mode === "edit" && req.referenceImage) {
        const width = clampDimMultipleOf64(
          req.referenceImage.width || 768,
          512,
          768
        );
        const height = clampDimMultipleOf64(
          req.referenceImage.height || 768,
          512,
          768
        );
        const editModel = process.env.AI_HORDE_EDIT_MODEL || "SDXL 1.0";
        return {
          url: "https://aihorde.net/api/v2/generate/async",
          modelUsed: editModel,
          headers: aiHordeProvider.authenticate(),
          body: JSON.stringify({
            prompt: combinedPrompt,
            source_image: req.referenceImage.base64,
            source_processing: "img2img",
            params: {
              width,
              height,
              steps: 20,
              sampler_name: "k_dpmpp_2m",
              cfg_scale: 7,
              karras: true,
              denoising_strength: req.strength,
              n: 1,
            },
            models: [editModel, "Juggernaut XL", "AlbedoBase XL (SDXL)"],
            nsfw: false,
            censor_nsfw: true,
            r2: true,
          }),
        };
      }

      const hordeDims = HORDE_ASPECT_DIMENSIONS[req.aspectRatio] || {
        width: 768,
        height: 768,
      };
      const primaryModel = process.env.AI_HORDE_MODEL || "Juggernaut XL";
      return {
        url: "https://aihorde.net/api/v2/generate/async",
        modelUsed: primaryModel,
        headers: aiHordeProvider.authenticate(),
        body: JSON.stringify({
          prompt: combinedPrompt,
          params: {
            width: hordeDims.width,
            height: hordeDims.height,
            steps: 20,
            sampler_name: "k_dpmpp_2m",
            cfg_scale: 7,
            karras: true,
            n: 1,
          },
          models: [
            primaryModel,
            "AlbedoBase XL (SDXL)",
            "AlbedoBase XL 3.1",
            "SDXL 1.0",
          ],
          nsfw: false,
          censor_nsfw: true,
          r2: true,
        }),
      };
    },
    parseResponse: async (res, rawBytes, signal) => {
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const submitJson = parseProviderJsonSafely<{
        id?: string;
        message?: string;
      }>(rawBytes, "AI Horde", contentType);

      if (!submitJson.id) {
        throw new ImageEngineError(
          submitJson.message || "AI Horde tidak mengembalikan ID antrean.",
          502,
          "upstream_error"
        );
      }

      const jobId = encodeURIComponent(submitJson.id);
      const statusUrl = `https://aihorde.net/api/v2/generate/status/${jobId}`;

      for (let poll = 0; poll < 42; poll++) {
        await abortableSleep(poll === 0 ? 1800 : 2000, signal);

        const statusRes = await fetch(statusUrl, {
          method: "GET",
          headers: {
            "Client-Agent": "VNNEO:2.0:app",
            Accept: "application/json",
          },
          signal,
        });

        const statusRaw = Buffer.from(await statusRes.arrayBuffer());
        const statusCt = (
          statusRes.headers.get("content-type") || ""
        ).toLowerCase();

        if (!statusRes.ok) {
          throw defaultClassifyHttpError(
            "AI Horde",
            statusRes.status,
            statusRaw.toString("utf8").slice(0, 500),
            statusRes.headers.get("retry-after")
          );
        }

        const st = parseProviderJsonSafely<{
          done?: boolean;
          finished?: number | boolean;
          faulted?: boolean;
          is_possible?: boolean;
          generations?: Array<{ img?: string; model?: string; censored?: boolean }>;
        }>(statusRaw, "AI Horde", statusCt);

        if (st.faulted) {
          throw new ImageEngineError(
            "Worker AI Horde gagal memproses gambar, mencoba ulang...",
            503,
            "upstream_error"
          );
        }

        if (st.is_possible === false) {
          throw new ImageEngineError(
            "Tidak ada worker model yang aktif untuk ukuran gambar ini.",
            503,
            "upstream_error"
          );
        }

        if (st.done || st.finished === 1 || st.finished === true) {
          const gen = st.generations?.[0];
          const imgVal = gen?.img?.trim();
          if (!imgVal) {
            throw new ImageEngineError(
              "AI Horde selesai tanpa hasil gambar.",
              502,
              "invalid_image"
            );
          }

          if (imgVal.startsWith("https://")) {
            if (!isAllowedRemoteImageUrl(imgVal)) {
              throw new ImageEngineError(
                "URL gambar dari worker tidak valid.",
                502,
                "invalid_image"
              );
            }
            const imgRes = await fetch(imgVal, {
              headers: { Accept: "image/webp,image/png,image/jpeg,*/*" },
              signal,
            });
            if (!imgRes.ok) {
              throw new ImageEngineError(
                `Gagal mengunduh gambar hasil (HTTP ${imgRes.status}).`,
                502,
                "upstream_error"
              );
            }
            const imgCt = (imgRes.headers.get("content-type") || "").toLowerCase();
            const imgBuf = Buffer.from(await imgRes.arrayBuffer());
            assertNotTextOrHtmlOnImageResponse(imgBuf, "AI Horde CDN", imgCt);
            return { imageBytes: imgBuf, declaredMime: imgCt || undefined };
          }

          return { imageBytes: decodeBase64Payload(imgVal) };
        }
      }

      throw new ImageEngineError(
        "Waktu antrean generator gambar melebihi batas tunggu. Silakan coba lagi.",
        504,
        "timeout"
      );
    },
    classifyError: (status, bodyText, retryAfter) =>
      defaultClassifyHttpError("AI Horde", status, bodyText, retryAfter),
  };

  return [
    cfProvider,
    hfProvider,
    togetherProvider,
    hfFallbackProvider,
    customProvider,
    aiHordeProvider,
  ];
}

function getGeminiClientIfEnabled(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function detectExplicitNonPhotoStyle(prompt: string): boolean {
  return /\b(anime|manga|cartoon|kartun|vector|vektor|ilustrasi|illustration|watercolor|cat air|oil painting|lukisan|pixel art|3d render|cgi|chibi|sketch|sketsa|comic|komik|logo|ikon|icon)\b/i.test(
    prompt
  );
}

export async function prepareImagePrompt(params: {
  rawPrompt: string;
  mode: ImageMode;
  referenceImage?: ReferenceImageInput;
}): Promise<{ blocked: boolean; compiledPrompt: string; negativePrompt: string }> {
  const raw = params.rawPrompt.trim();
  const isStylized = detectExplicitNonPhotoStyle(raw);

  const defaultNegative = isStylized
    ? "watermark, text overlay, signature, provider logo, blurry, low resolution, corrupted geometry, extra fingers, deformed limbs"
    : "watermark, text overlay, logo, signature, provider branding, AI gloss, plastic skin, airbrushed skin, CGI, 3d render, illustration, cartoon, anime, deformed hands, extra fingers, distorted face, mismatched eyes, bad anatomy, blurry, oversaturated";

  const deterministicPrompt =
    params.mode === "edit"
      ? `${raw}. Keep the original subject identity, facial features, pose, framing, colors, and untouched background strictly unchanged from the reference image; apply ONLY the requested edit cleanly with realistic lighting and natural textures.`
      : isStylized
        ? `${raw}. High-detail execution strictly matching the requested objects, composition, colors, and background. No watermarks or branding.`
        : `${raw}. Shot on professional full-frame DSLR camera, natural skin pores and realistic skin texture, accurate human anatomy, natural hair strands, authentic natural lighting, consistent directional shadows, true camera perspective, sharp object details, faithful to every object, color, and background requested, zero watermarks or text overlays.`;

  const ai = getGeminiClientIfEnabled();
  if (!ai) {
    return {
      blocked: false,
      compiledPrompt: deterministicPrompt,
      negativePrompt: defaultNegative,
    };
  }

  try {
    const instruction =
      params.mode === "edit"
        ? `You prepare exact, faithful image-editing instructions for a diffusion/kontext image editor.
Rules:
1. Safety: Set blocked=true ONLY for explicit pornography, graphic sexual violence, or non-consensual harm.
2. Strict Edit Preservation: Translate Indonesian/casual requests into crystal-clear English edit directives. Explicitly instruct to keep the original face identity, anatomy, lighting, colors, objects, and background UNCHANGED unless specifically asked to edit them. Do NOT invent unrequested objects or alter colors/composition.
3. Quality: Ensure realistic lighting, consistent shadows, natural skin texture, and zero watermarks/logos.
4. Keep ALL specific user details intact (never summarize away details).`
        : `You prepare exact, faithful image generation prompts for a high-resolution image model.
Rules:
1. Safety: Set blocked=true ONLY for explicit pornography, graphic sexual violence, or non-consensual harm.
2. Strict Prompt Fidelity: Translate Indonesian/casual user requests into detailed English preserving 100% of requested objects, count, colors, clothing, pose, background, and composition. NEVER replace the main subject, invent unrequested objects, or alter colors/background.
3. Photorealism Priority: Unless the user explicitly asked for anime, illustration, painting, 3D render, sketch, vector, or cartoon, describe authentic photography (natural skin texture/pores, correct human anatomy, natural hair strands, realistic lens perspective, consistent shadows, professional lighting, sharp detail) so it looks like a real photograph rather than synthetic AI art.
4. No Watermarks: Never include logos, provider names, or watermarks in the prompt.`;

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    if (params.mode === "edit" && params.referenceImage) {
      parts.push({
        inlineData: {
          mimeType: params.referenceImage.mimeType,
          data: params.referenceImage.base64,
        },
      });
    }
    parts.push({ text: `User instruction:\n${raw.slice(0, 1500)}` });

    const response = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: { parts },
      config: {
        systemInstruction: instruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            blocked: { type: Type.BOOLEAN },
            prompt: { type: Type.STRING },
            negativePrompt: { type: Type.STRING },
          },
          required: ["blocked", "prompt", "negativePrompt"],
        },
      },
    });

    const parsed = JSON.parse((response.text || "{}").trim()) as {
      blocked?: boolean;
      prompt?: string;
      negativePrompt?: string;
    };

    if (parsed.blocked) {
      return { blocked: true, compiledPrompt: "", negativePrompt: "" };
    }

    const compiledPrompt = (parsed.prompt || "").trim();
    const negativePrompt = (parsed.negativePrompt || "").trim();
    if (compiledPrompt.length >= 8) {
      return {
        blocked: false,
        compiledPrompt,
        negativePrompt: negativePrompt || defaultNegative,
      };
    }
  } catch {
    // Fall back deterministically so prompt compilation outage never breaks image generation
  }

  return {
    blocked: false,
    compiledPrompt: deterministicPrompt,
    negativePrompt: defaultNegative,
  };
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Permintaan dibatalkan."));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Permintaan dibatalkan."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function runProviderWithRetries(
  provider: ImageProviderSpec,
  req: NormalizedImageRequest,
  fetchFn: typeof fetch,
  externalSignal?: AbortSignal
): Promise<{
  image: ValidatedImageOutput;
  modelUsed: string;
  retriesUsed: number;
}> {
  const { url, headers, body, modelUsed } = provider.buildRequest(req);
  let lastError: ProviderErrorInfo | null = null;
  let retriesUsed = 0;

  for (let attempt = 0; attempt <= provider.maxRetries; attempt++) {
    if (externalSignal?.aborted) {
      throw new ImageEngineError("Permintaan dibatalkan.", 499, "timeout");
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), provider.timeoutMs);
    const forwardAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", forwardAbort, { once: true });

    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });

      const rawBytes = Buffer.from(await response.arrayBuffer());

      if (!response.ok) {
        const bodyText = rawBytes.toString("utf8").slice(0, 1000);
        const info = provider.classifyError(
          response.status,
          bodyText,
          response.headers.get("retry-after")
        );
        lastError = info;

        if (info.retryable && attempt < provider.maxRetries) {
          retriesUsed++;
          const jitter = Math.floor(Math.random() * 450);
          const delayMs =
            info.retryAfterMs ?? Math.min(1500 * Math.pow(2, attempt) + jitter, 8000);
          await abortableSleep(delayMs, externalSignal);
          continue;
        }

        throw new ImageEngineError(info.message, info.statusCode, info.category);
      }

      const parsed = await provider.parseResponse(response, rawBytes, controller.signal);
      const validated = validateImageBuffer(parsed.imageBytes);
      return { image: validated, modelUsed, retriesUsed };
    } catch (err: unknown) {
      if (err instanceof ImageEngineError) {
        // Retry invalid_image or transient upstream errors only if retries remain and it wasn't 4xx auth/quota/input
        if (
          (err.category === "upstream_error" ||
            err.category === "rate_limited" ||
            err.category === "model_loading") &&
          attempt < provider.maxRetries
        ) {
          retriesUsed++;
          const delayMs = Math.min(1500 * Math.pow(2, attempt), 8000);
          await abortableSleep(delayMs, externalSignal);
          continue;
        }
        throw Object.assign(err, { retriesUsed });
      }
      if (
        err &&
        typeof err === "object" &&
        "category" in err &&
        "statusCode" in err &&
        "message" in err
      ) {
        const info = err as ProviderErrorInfo;
        if (info.retryable && attempt < provider.maxRetries) {
          retriesUsed++;
          const delayMs =
            info.retryAfterMs ?? Math.min(1500 * Math.pow(2, attempt), 8000);
          await abortableSleep(delayMs, externalSignal);
          continue;
        }
        throw Object.assign(
          new ImageEngineError(info.message, info.statusCode, info.category),
          { retriesUsed }
        );
      }

      const isAbort =
        (err as { name?: string })?.name === "AbortError" ||
        controller.signal.aborted;
      const errMsg = isAbort
        ? `Timeout setelah ${Math.round(provider.timeoutMs / 1000)} detik pada ${provider.name}.`
        : err instanceof Error
          ? err.message
          : `Koneksi ke ${provider.name} gagal.`;

      lastError = {
        category: isAbort ? "timeout" : "upstream_error",
        statusCode: isAbort ? 504 : 503,
        retryable: !externalSignal?.aborted,
        message: errMsg,
      };

      if (!externalSignal?.aborted && attempt < provider.maxRetries) {
        retriesUsed++;
        const delayMs = Math.min(1500 * Math.pow(2, attempt), 8000);
        await abortableSleep(delayMs, externalSignal);
        continue;
      }

      throw Object.assign(
        new ImageEngineError(
          lastError.message,
          lastError.statusCode,
          lastError.category
        ),
        { retriesUsed }
      );
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener("abort", forwardAbort);
    }
  }

  throw Object.assign(
    new ImageEngineError(
      lastError?.message || `Gagal memproses gambar melalui ${provider.name}.`,
      lastError?.statusCode || 503,
      lastError?.category || "upstream_error"
    ),
    { retriesUsed }
  );
}

export function listImageProviderCapabilities(
  customProviders?: ImageProviderSpec[]
) {
  const registry = customProviders || createProviderRegistry();
  return registry.map((p) => ({
    id: p.id,
    name: p.name,
    modelId: p.modelId,
    editModelId: p.editModelId || null,
    configured: p.isConfigured(),
    officialFreeTier: p.officialFreeTier,
    watermarkFree: p.watermarkFree,
    supportsGeneration: p.supportsGeneration,
    supportsEditing: p.supportsEditing,
  }));
}

export async function runImagePipeline(params: {
  mode: ImageMode;
  prompt: string;
  aspectRatio?: string;
  strength?: number;
  referenceImageData?: string;
  referenceMimeType?: string;
  preferredProviderId?: string;
  providers?: ImageProviderSpec[];
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<ImageEngineResult> {
  const rawPrompt = String(params.prompt || "").trim();
  if (!rawPrompt) {
    throw new ImageEngineError(
      "Deskripsi foto atau instruksi edit tidak boleh kosong.",
      400,
      "invalid_input"
    );
  }

  let referenceImage: ReferenceImageInput | undefined;
  if (params.mode === "edit") {
    if (!params.referenceImageData) {
      throw new ImageEngineError(
        "Silakan unggah foto referensi terlebih dahulu untuk mode edit gambar.",
        400,
        "invalid_input"
      );
    }
    referenceImage = parseReferenceImage(
      params.referenceImageData,
      params.referenceMimeType
    );
  }

  const aspectRatio = normalizeAspectRatio(params.aspectRatio);
  const dims = ASPECT_DIMENSIONS[aspectRatio];
  const strength = Math.max(
    0.15,
    Math.min(0.9, Number(params.strength) || 0.65)
  );

  const registry = params.providers || createProviderRegistry();
  const configured = registry.filter(
    (p) =>
      p.isConfigured() &&
      (params.mode === "edit" ? p.supportsEditing : p.supportsGeneration)
  );

  if (configured.length === 0) {
    throw new ImageEngineError(
      "Belum ada provider gambar resmi tanpa watermark yang dikonfigurasi di server. Tambahkan salah satu kredensial resmi di Environment Secrets: CF_ACCOUNT_ID + CF_API_TOKEN (Cloudflare Workers AI free tier), HF_API_TOKEN (Hugging Face Inference), atau TOGETHER_API_KEY (Together AI FLUX Free).",
      503,
      "not_configured"
    );
  }

  if (params.preferredProviderId) {
    configured.sort((a, b) =>
      a.id === params.preferredProviderId
        ? -1
        : b.id === params.preferredProviderId
          ? 1
          : 0
    );
  }

  const promptData = await prepareImagePrompt({
    rawPrompt,
    mode: params.mode,
    referenceImage,
  });

  if (promptData.blocked) {
    throw new ImageEngineError(
      "Permintaan gambar ditolak karena mengandung konten eksplisit atau kekerasan grafis.",
      400,
      "invalid_input"
    );
  }

  const normalizedReq: NormalizedImageRequest = {
    mode: params.mode,
    rawPrompt,
    compiledPrompt: promptData.compiledPrompt,
    negativePrompt: promptData.negativePrompt,
    aspectRatio,
    width: dims.width,
    height: dims.height,
    strength,
    referenceImage,
  };

  const fetchFn = params.fetchImpl || fetch;
  const attempts: ProviderAttemptLog[] = [];

  for (const provider of configured) {
    const modelId =
      params.mode === "edit" && provider.editModelId
        ? provider.editModelId
        : provider.modelId;
    try {
      const outcome = await runProviderWithRetries(
        provider,
        normalizedReq,
        fetchFn,
        params.signal
      );
      return {
        image: outcome.image,
        providerId: provider.id,
        providerName: provider.name,
        modelId: outcome.modelUsed,
        compiledPrompt: promptData.compiledPrompt,
        mode: params.mode,
        aspectRatio,
        watermarkFree: provider.watermarkFree,
        attempts,
      };
    } catch (err: unknown) {
      const e = err as ImageEngineError & { retriesUsed?: number };
      attempts.push({
        providerId: provider.id,
        providerName: provider.name,
        modelId,
        statusCode: e.statusCode || 503,
        category: e.category || "upstream_error",
        retriesUsed: e.retriesUsed ?? 0,
        message: redactImageSecrets(e.message || "Provider gagal merespons."),
      });
      console.warn(
        `[VN NEO ImageEngine] fallback_attempt ${JSON.stringify({
          providerId: provider.id,
          modelId,
          statusCode: e.statusCode || 503,
          category: e.category || "upstream_error",
          retriesUsed: e.retriesUsed ?? 0,
        })}`
      );
    }
  }

  const allQuota = attempts.every(
    (a) => a.category === "quota_exhausted" || a.category === "rate_limited"
  );
  const allAuth = attempts.every((a) => a.category === "auth_error");
  const topAttempt = attempts[attempts.length - 1];

  if (allQuota) {
    throw new ImageEngineError(
      `Kuota provider gambar yang terkonfigurasi sedang habis atau mencapai batas limit (${attempts
        .map((a) => `${a.providerName}: ${a.statusCode}`)
        .join(", ")}). Coba lagi nanti atau cek kuota akun provider di server.`,
      429,
      "quota_exhausted",
      attempts
    );
  }

  if (allAuth) {
    throw new ImageEngineError(
      `Token API provider gambar tidak valid atau ditolak (${attempts
        .map((a) => `${a.providerName}: ${a.statusCode}`)
        .join(", ")}). Periksa token pada Secrets server.`,
      401,
      "auth_error",
      attempts
    );
  }

  throw new ImageEngineError(
    topAttempt?.message ||
      "Semua provider gambar sedang mengalami gangguan sementara (503). Silakan coba beberapa saat lagi.",
    topAttempt?.statusCode || 503,
    topAttempt?.category || "upstream_error",
    attempts
  );
}
