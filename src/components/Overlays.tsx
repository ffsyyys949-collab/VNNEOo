import React, { useEffect } from "react";
import { ArrowLeft, Download, Pencil } from "lucide-react";
import { downloadFileSafely } from "../utils/nativeBridge";

interface CodePreviewViewProps {
  preview: { code: string; lang: string } | null;
  onClose: () => void;
  backLabel: string;
}

export const CodePreviewView: React.FC<CodePreviewViewProps> = ({
  preview,
  onClose,
  backLabel,
}) => {
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, onClose]);

  if (!preview) return null;

  const srcDoc =
    preview.lang.toLowerCase() === "svg"
      ? `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#ffffff;">${preview.code}</body></html>`
      : preview.code;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#fafafa] dark:bg-[#0b0b0d]">
      <header className="safe-top h-14 px-3 sm:px-5 border-b border-black/[0.08] dark:border-white/[0.08] flex items-center justify-between shrink-0 bg-[#fafafa] dark:bg-[#0b0b0d]">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[#09090b] dark:hover:text-white cursor-pointer shrink-0"
            aria-label={backLabel}
            title={backLabel}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[13.5px] font-mono font-medium uppercase tracking-wide text-[#09090b] dark:text-[#f4f4f5] truncate">
            {preview.lang}
          </span>
        </div>
      </header>
      <iframe
        title="Live Code Preview"
        srcDoc={srcDoc}
        sandbox="allow-scripts"
        className="flex-1 w-full bg-white border-0"
      />
    </div>
  );
};

interface ImageLightboxProps {
  image: { src: string; alt: string } | null;
  backLabel: string;
  downloadLabel: string;
  editLabel: string;
  onEditImage?: (src: string, alt: string) => void;
  onClose: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  image,
  backLabel,
  downloadLabel,
  editLabel,
  onEditImage,
  onClose,
}) => {
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [image, onClose]);

  if (!image) return null;

  const mimeMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/.exec(image.src);
  const imgMime = mimeMatch?.[1] || "image/png";
  const imgExt =
    imgMime === "image/jpeg"
      ? "jpg"
      : imgMime === "image/webp"
        ? "webp"
        : "png";

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-[#0b0b0d] text-[#f4f4f5]"
      onClick={onClose}
    >
      <header
        onClick={(e) => e.stopPropagation()}
        className="safe-top h-14 px-3 sm:px-5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-[#0b0b0d]"
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 flex items-center justify-center rounded-full text-[#a1a1aa] hover:bg-white/[0.08] hover:text-white cursor-pointer shrink-0"
            aria-label={backLabel}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[13px] text-[#a1a1aa] truncate">
            {image.alt}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onEditImage && (
            <button
              type="button"
              onClick={() => {
                onEditImage(image.src, image.alt);
                onClose();
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-white/[0.14] text-[12.5px] font-medium text-[#e4e4e7] hover:bg-white/[0.08] cursor-pointer whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{editLabel}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              void downloadFileSafely(
                `vn-neo-image-${Date.now()}.${imgExt}`,
                image.src,
                imgMime
              )
            }
            className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#f4f4f5] text-[#0b0b0d] text-[12.5px] font-medium hover:opacity-90 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloadLabel}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex items-center justify-center p-4 overflow-hidden">
        <img
          src={image.src}
          alt={image.alt}
          className="max-w-full max-h-full rounded-[28px] object-contain"
          onClick={(e) => e.stopPropagation()}
          referrerPolicy="no-referrer"
        />
      </div>
    </div>
  );
};
