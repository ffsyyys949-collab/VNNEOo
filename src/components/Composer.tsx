import React, { useRef, useState, useEffect } from "react";
import {
  Plus,
  Globe,
  Lightbulb,
  Mic,
  MicOff,
  ArrowUp,
  Square,
  X,
  Image as ImageIcon,
  FileText,
  Camera,
} from "lucide-react";
import type { Attachment, LanguageMode } from "../types/chat";
import { getT } from "../utils/i18n";
import { AnchoredSelect } from "./ui";

interface ComposerProps {
  input: string;
  onInputChange: (value: string) => void;
  attachments: Attachment[];
  onAddAttachments: (files: FileList | File[]) => void;
  onRemoveAttachment: (id: string) => void;
  useSearch: boolean;
  onToggleSearch: () => void;
  useDeepThink: boolean;
  onToggleDeepThink: () => void;
  usePhotoMode: boolean;
  onTogglePhotoMode: () => void;
  photoAspectRatio: string;
  onPhotoAspectRatioChange: (ratio: string) => void;
  isStreaming: boolean;
  onSend: () => void;
  onStop: () => void;
  language: LanguageMode;
  autoFocus?: boolean;
  fullWidth?: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const Composer: React.FC<ComposerProps> = ({
  input,
  onInputChange,
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  useSearch,
  onToggleSearch,
  useDeepThink,
  onToggleDeepThink,
  usePhotoMode,
  onTogglePhotoMode,
  photoAspectRatio,
  onPhotoAspectRatioChange,
  isStreaming,
  onSend,
  onStop,
  language,
  autoFocus = true,
  fullWidth = false,
}) => {
  const t = getT(language);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [autoFocus]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(el.scrollHeight, 180);
    el.style.height = `${Math.max(nextHeight, 24)}px`;
  }, [input]);

  useEffect(() => {
    if (!attachMenuOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (
        attachMenuRef.current &&
        !attachMenuRef.current.contains(e.target as Node)
      ) {
        setAttachMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAttachMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [attachMenuOpen]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const canSend =
    !isStreaming && (input.trim().length > 0 || attachments.length > 0);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  const toggleVoice = () => {
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore stop errors in WebView
      }
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return;

    try {
      const rec = new SpeechRec();
      rec.lang = language === "id" ? "id-ID" : "en-US";
      rec.interimResults = false;
      rec.continuous = false;

      const baseText = input;
      rec.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i++) {
          parts.push(event.results[i][0].transcript);
        }
        const spoken = parts.join(" ").trim();
        if (spoken) {
          onInputChange(baseText ? `${baseText.trimEnd()} ${spoken}` : spoken);
        }
      };
      rec.onerror = () => setIsListening(false);
      rec.onend = () => setIsListening(false);

      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
    }
  };

  const hasSpeechSupport =
    typeof window !== "undefined" &&
    Boolean(
      (
        window as unknown as {
          SpeechRecognition?: unknown;
          webkitSpeechRecognition?: unknown;
        }
      ).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown })
          .webkitSpeechRecognition
    );

  return (
    <div
      className={`w-full mx-auto transition-all ${
        fullWidth ? "max-w-[1100px]" : "max-w-[768px]"
      }`}
    >
      <div className="relative rounded-[32px] bg-white dark:bg-[#141417] border border-black/[0.11] dark:border-white/[0.1] px-4 pt-3.5 pb-2.5 transition-colors focus-within:border-black/25 dark:focus-within:border-white/25 shadow-sm">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 pb-2.5 mb-1.5 border-b border-black/[0.06] dark:border-white/[0.06]">
            {attachments.map((att) =>
              att.kind === "image" ? (
                <div
                  key={att.id}
                  className="relative group w-16 h-16 rounded-[20px] overflow-hidden border border-black/10 dark:border-white/15 bg-[#f4f4f5] dark:bg-[#1b1b20]"
                >
                  <img
                    src={att.data}
                    alt={att.name}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.id)}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/80 text-white flex items-center justify-center hover:bg-black transition-colors cursor-pointer"
                    aria-label="Remove attachment"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div
                  key={att.id}
                  className="relative flex items-center gap-2 pl-3 pr-8 py-2 rounded-full border border-black/10 dark:border-white/12 bg-[#f4f4f5] dark:bg-[#1b1b20] text-xs text-[#09090b] dark:text-[#e4e4e7] max-w-[200px]"
                >
                  <FileText className="w-4 h-4 shrink-0 text-[#71717a]" />
                  <span className="truncate font-medium">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.id)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-[#71717a] hover:text-[#09090b] dark:hover:text-white cursor-pointer"
                    aria-label="Remove file"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )
            )}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={(e) => {
            const files = e.clipboardData?.files;
            if (files && files.length > 0) {
              e.preventDefault();
              onAddAttachments(files);
            }
          }}
          placeholder={
            isListening
              ? t.voiceListening
              : usePhotoMode
                ? attachments.some((a) => a.kind === "image")
                  ? t.editingPhoto
                  : t.creatingPhoto
                : t.placeholder
          }
          className="w-full resize-none bg-transparent text-[15px] leading-[1.5] text-[#09090b] dark:text-[#f4f4f5] placeholder:text-[#71717a] focus:outline-none px-1 max-h-[180px] overflow-y-auto"
          aria-label={t.placeholder}
        />

        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) onAddAttachments(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.md,.csv,.json,.js,.ts,.tsx,.jsx,.py,.html,.css,.xml,.yaml,.yml,.sql,.log,.zip,.apk,.kt,.kts,.java,.gradle,.properties,.pro,.lua,.luau,.cs,.cpp,.c,.h,.php,.sh"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) onAddAttachments(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="flex items-center justify-between pt-2.5 gap-1.5">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0 relative">
            <div ref={attachMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setAttachMenuOpen((prev) => !prev)}
                aria-expanded={attachMenuOpen}
                className={`w-9 h-9 rounded-full flex items-center justify-center border border-black/[0.08] dark:border-white/[0.1] transition-colors cursor-pointer ${
                  attachMenuOpen
                    ? "bg-black/[0.08] dark:bg-white/[0.12] text-[#09090b] dark:text-white"
                    : "text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#09090b] dark:hover:text-white"
                }`}
                title={t.attach}
                aria-label={t.attach}
              >
                <Plus className="w-[18px] h-[18px]" />
              </button>

              {attachMenuOpen && (
                <div className="vn-menu-enter absolute left-0 bottom-full mb-2.5 z-50 w-60 max-w-[calc(100vw-32px)] rounded-[28px] bg-white dark:bg-[#1b1b20] border border-black/[0.12] dark:border-white/[0.12] shadow-md p-1.5 text-[13px] text-[#09090b] dark:text-[#f4f4f5]">
                  <button
                    type="button"
                    onClick={() => {
                      imageInputRef.current?.click();
                      setAttachMenuOpen(false);
                    }}
                    className="w-full min-h-[42px] flex items-center gap-2.5 px-3.5 py-2 rounded-full text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa] shrink-0" />
                    <span className="truncate">{t.attachImage}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      fileInputRef.current?.click();
                      setAttachMenuOpen(false);
                    }}
                    className="w-full min-h-[42px] flex items-center gap-2.5 px-3.5 py-2 rounded-full text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa] shrink-0" />
                    <span className="truncate">{t.attachText}</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onTogglePhotoMode}
              className={`min-h-[36px] px-3.5 rounded-full flex items-center gap-1.5 text-[12.5px] font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                usePhotoMode
                  ? "bg-[#09090b] text-white border-[#09090b] dark:bg-[#f4f4f5] dark:text-[#0b0b0d] dark:border-[#f4f4f5]"
                  : "border-black/[0.1] dark:border-white/[0.1] text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              }`}
              title={t.createPhoto}
            >
              <Camera className="w-3.5 h-3.5 shrink-0" />
              <span>{t.createPhoto}</span>
            </button>

            {usePhotoMode && (
              <AnchoredSelect
                value={photoAspectRatio}
                onChange={onPhotoAspectRatioChange}
                ariaLabel={t.photoAspectLabel}
                align="left"
                direction="up"
                compact
                options={[
                  { value: "1:1", label: "1:1" },
                  { value: "3:4", label: "3:4" },
                  { value: "4:3", label: "4:3" },
                  { value: "9:16", label: "9:16" },
                  { value: "16:9", label: "16:9" },
                ]}
              />
            )}

            <button
              type="button"
              onClick={onToggleSearch}
              className={`min-h-[36px] px-3.5 rounded-full flex items-center gap-1.5 text-[12.5px] font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                useSearch
                  ? "bg-[#09090b] text-white border-[#09090b] dark:bg-[#f4f4f5] dark:text-[#0b0b0d] dark:border-[#f4f4f5]"
                  : "border-black/[0.1] dark:border-white/[0.1] text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              }`}
              title={t.searchWeb}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>{t.searchWeb}</span>
            </button>

            <button
              type="button"
              onClick={onToggleDeepThink}
              className={`min-h-[36px] px-3.5 rounded-full flex items-center gap-1.5 text-[12.5px] font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                useDeepThink
                  ? "bg-[#09090b] text-white border-[#09090b] dark:bg-[#f4f4f5] dark:text-[#0b0b0d] dark:border-[#f4f4f5]"
                  : "border-black/[0.1] dark:border-white/[0.1] text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              }`}
              title={t.deepThink}
            >
              <Lightbulb className="w-3.5 h-3.5 shrink-0" />
              <span>{t.deepThink}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {hasSpeechSupport && (
              <button
                type="button"
                onClick={toggleVoice}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  isListening
                    ? "bg-red-500/15 text-red-500"
                    : "text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#09090b] dark:hover:text-white"
                }`}
                title={isListening ? t.voiceListening : t.voiceInput}
                aria-label={t.voiceInput}
              >
                {isListening ? (
                  <MicOff className="w-[18px] h-[18px]" />
                ) : (
                  <Mic className="w-[18px] h-[18px]" />
                )}
              </button>
            )}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="w-9 h-9 rounded-full bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] flex items-center justify-center hover:opacity-90 transition-opacity cursor-pointer"
                title={t.stopGenerating}
                aria-label={t.stopGenerating}
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSend}
                disabled={!canSend}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-all ${
                  canSend
                    ? "bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] hover:opacity-90 cursor-pointer"
                    : "bg-black/[0.06] dark:bg-white/[0.08] text-black/25 dark:text-white/25 cursor-not-allowed"
                }`}
                title={t.send}
                aria-label={t.send}
              >
                <ArrowUp className="w-[18px] h-[18px] stroke-[2.2]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
