export async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "-9999px";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function shareTextSafely(
  title: string,
  text: string
): Promise<"shared" | "copied" | "failed"> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text });
      return "shared";
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        return "failed";
      }
      // fallback to clipboard
    }
  }

  const copied = await copyTextSafely(text);
  return copied ? "copied" : "failed";
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const parts = dataUrl.split(",");
    if (parts.length < 2) return null;
    const header = parts[0];
    const mimeMatch = /data:([^;]+);/i.exec(header);
    const mime = mimeMatch ? mimeMatch[1] : "application/octet-stream";
    const binary = atob(parts[1]);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export async function downloadFileSafely(
  filename: string,
  contentOrUrl: string | Blob,
  mimeType = "application/octet-stream"
): Promise<void> {
  let blob: Blob | null = null;
  if (contentOrUrl instanceof Blob) {
    blob = contentOrUrl;
  } else if (contentOrUrl.startsWith("data:")) {
    blob = dataUrlToBlob(contentOrUrl);
  } else if (
    contentOrUrl.startsWith("http://") ||
    contentOrUrl.startsWith("https://") ||
    contentOrUrl.startsWith("/")
  ) {
    const res = await fetch(contentOrUrl);
    if (!res.ok) {
      throw new Error(`Gagal mengunduh file (${res.status}).`);
    }
    blob = await res.blob();
  } else {
    blob = new Blob([contentOrUrl], { type: mimeType });
  }

  // On mobile/native APKs where <a download> may be ignored by WebView, try Web Share file API first if available
  const isMobileLike =
    typeof navigator !== "undefined" &&
    /android|iphone|ipad|ipod|;\s*wv\)/i.test(navigator.userAgent || "");

  if (
    isMobileLike &&
    blob &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof File !== "undefined"
  ) {
    try {
      const file = new File([blob], filename, {
        type: blob.type || mimeType,
      });
      const nav = navigator as Navigator & {
        canShare?: (data: { files?: File[] }) => boolean;
      };
      if (!nav.canShare || nav.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return;
      }
    } catch {
      // fall through to anchor download
    }
  }

  if (blob) {
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
    return;
  }

  if (typeof contentOrUrl === "string") {
    const a = document.createElement("a");
    a.href = contentOrUrl;
    a.download = filename;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}
