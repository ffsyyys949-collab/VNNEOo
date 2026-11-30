const STORAGE_KEY = "vn_neo_api_base_url";

function normalizeBaseUrl(raw: string | undefined | null): string {
  if (!raw) return "";
  let cleaned = raw.trim().replace(/\/+$/, "");
  if (!cleaned) return "";
  try {
    const parsed = new URL(cleaned);
    if (
      typeof window !== "undefined" &&
      window.location?.protocol === "https:" &&
      parsed.protocol === "http:" &&
      parsed.host === window.location.host
    ) {
      parsed.protocol = "https:";
    }
    const cleanPath = parsed.pathname.replace(/\/api(?:\/.*)?$/i, "").replace(/\/+$/, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return cleaned.replace(/\/api(?:\/.*)?$/i, "").replace(/\/+$/, "");
  }
}

export function isNativeContainer(): boolean {
  if (typeof window === "undefined") return false;
  const protocol = window.location?.protocol || "";
  if (
    protocol === "capacitor:" ||
    protocol === "ionic:" ||
    protocol === "file:"
  ) {
    return true;
  }
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    cordova?: unknown;
  };
  if (win.Capacitor?.isNativePlatform?.() || win.cordova) {
    return true;
  }
  return false;
}

export function isAndroidWebView(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /;\s*wv\)/i.test(ua) || isNativeContainer();
}

export function getSavedApiBaseUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    return normalizeBaseUrl(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return "";
  }
}

export function setSavedApiBaseUrl(url: string): void {
  if (typeof window === "undefined") return;
  try {
    const cleaned = normalizeBaseUrl(url);
    if (cleaned) {
      window.localStorage.setItem(STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getApiBaseUrl(): string {
  const saved = getSavedApiBaseUrl();
  if (saved) return saved;

  const envUrl = normalizeBaseUrl(
    import.meta.env.VITE_API_BASE_URL as string | undefined
  );
  if (envUrl) return envUrl;

  return "";
}

export function apiUrl(path: string): string {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

export async function parseJsonResponseSafely<T>(
  res: Response,
  label = "server"
): Promise<T> {
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    throw new Error(
      `Respons ${label} kosong tanpa konten (HTTP ${res.status}).`
    );
  }

  if (
    contentType.includes("text/html") ||
    /^<!doctype/i.test(trimmed) ||
    /^<html/i.test(trimmed) ||
    /^<head/i.test(trimmed) ||
    /^<body/i.test(trimmed)
  ) {
    throw new Error(
      `Endpoint ${label} mengembalikan halaman HTML bukan data JSON (HTTP ${res.status}). Periksa koneksi backend atau URL server.`
    );
  }

  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    throw new Error(
      `Respons ${label} bukan format JSON yang valid (HTTP ${res.status}, Content-Type: ${contentType || "unknown"}).`
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      `Format JSON dari ${label} tidak lengkap atau rusak (HTTP ${res.status}, Content-Type: ${contentType || "unknown"}).`
    );
  }
}

