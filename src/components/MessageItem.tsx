import React, { useState, useEffect, useRef } from "react";
import {
  Copy,
  Check,
  Pencil,
  RotateCcw,
  Volume2,
  Square,
  ThumbsUp,
  ThumbsDown,
  ChevronDown,
  ChevronRight,
  Globe,
  FileText,
  FileCode2,
  FolderArchive,
  Eye,
  ExternalLink,
  Download,
  Loader2,
  Smartphone,
} from "lucide-react";
import type { ChatMessage, LanguageMode, VoicePreset } from "../types/chat";
import { getT } from "../utils/i18n";
import { VNNeoEmblem } from "./ChatLogo";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { getAuthHeaders } from "../lib/firebase";
import { apiUrl, parseJsonResponseSafely } from "../lib/api";
import { copyTextSafely, downloadFileSafely } from "../utils/nativeBridge";
import { formatByteSize } from "../utils/fileParser";
import {
  playVoiceWithFallback,
  type ActiveSpeechHandle,
} from "../utils/speechPlayer";

interface MessageItemProps {
  message: ChatMessage;
  isStreamingThis: boolean;
  streamingPendingFile?: string | null;
  language: LanguageMode;
  voicePreset: VoicePreset;
  fullWidth: boolean;
  onEditUserMessage: (messageId: string, newContent: string) => void;
  onRegenerate: (assistantMessageId: string) => void;
  onFeedback: (messageId: string, feedback: "up" | "down" | null) => void;
  onPreviewHtml: (code: string, lang: string) => void;
  onImageClick: (src: string, alt: string) => void;
  onEditImage?: (imageUrl: string, prompt: string) => void;
}

export const MessageItem: React.FC<MessageItemProps> = ({
  message,
  isStreamingThis,
  streamingPendingFile,
  language,
  voicePreset,
  fullWidth,
  onEditUserMessage,
  onRegenerate,
  onFeedback,
  onPreviewHtml,
  onImageClick,
  onEditImage,
}) => {
  const t = getT(language);
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const [voiceState, setVoiceState] = useState<"idle" | "loading" | "playing">(
    "idle"
  );
  const [thoughtOpen, setThoughtOpen] = useState(false);
  const [expandedFileId, setExpandedFileId] = useState<string | null>(null);
  const [isBundlingZip, setIsBundlingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [imageBroken, setImageBroken] = useState(false);
  const speechHandleRef = useRef<ActiveSpeechHandle | null>(null);

  useEffect(() => {
    setEditDraft(message.content);
  }, [message.content]);

  useEffect(() => {
    setImageBroken(false);
  }, [message.generatedImage?.url]);

  useEffect(() => {
    return () => {
      if (speechHandleRef.current) {
        speechHandleRef.current.stop();
        speechHandleRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextSafely(message.content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleReadAloud = async () => {
    if (voiceState === "playing" && speechHandleRef.current) {
      speechHandleRef.current.stop();
      speechHandleRef.current = null;
      setVoiceState("idle");
      return;
    }
    if (voiceState === "loading") return;

    try {
      setVoiceState("loading");
      speechHandleRef.current?.stop();
      const handle = await playVoiceWithFallback({
        text: message.content,
        language,
        voicePreset,
        onStart: () => setVoiceState("playing"),
        onEnd: () => {
          speechHandleRef.current = null;
          setVoiceState("idle");
        },
      });
      speechHandleRef.current = handle;
    } catch {
      speechHandleRef.current = null;
      setVoiceState("idle");
    }
  };

  const containerWidth = fullWidth
    ? "max-w-[1100px] px-4 sm:px-8"
    : "max-w-[768px] px-4";

  if (message.role === "user") {
    return (
      <div className={`group w-full mx-auto py-2.5 ${containerWidth}`}>
        {isEditing ? (
          <div className="w-full rounded-[28px] bg-white dark:bg-[#141417] p-4 border border-black/[0.12] dark:border-white/[0.12]">
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={3}
              className="w-full bg-transparent text-[15px] leading-[1.55] text-[#09090b] dark:text-[#f4f4f5] focus:outline-none resize-y"
              autoFocus
            />
            <div className="flex justify-end gap-2 mt-2.5">
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.content);
                  setIsEditing(false);
                }}
                className="min-h-[38px] px-4 py-1.5 rounded-full text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.12] text-[#09090b] dark:text-[#e4e4e7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  const trimmed = editDraft.trim();
                  if (trimmed) {
                    setIsEditing(false);
                    onEditUserMessage(message.id, trimmed);
                  }
                }}
                className="min-h-[38px] px-4 py-1.5 rounded-full text-[13px] font-medium bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] hover:opacity-90 cursor-pointer"
              >
                {t.saveSend}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-end">
            {message.attachments && message.attachments.length > 0 && (
              <div className="flex flex-wrap justify-end gap-2 mb-2 max-w-[85%]">
                {message.attachments.map((att) =>
                  att.kind === "image" ? (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => onImageClick(att.data, att.name)}
                      className="rounded-[24px] overflow-hidden border border-black/10 dark:border-white/10 max-w-[240px] max-h-[240px] cursor-pointer hover:opacity-95 transition-opacity"
                    >
                      <img
                        src={att.data}
                        alt={att.name}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    </button>
                  ) : (
                    <div
                      key={att.id}
                      className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#f3f3f5] dark:bg-[#18181b] border border-black/[0.08] dark:border-white/[0.09] text-xs text-[#09090b] dark:text-[#e4e4e7]"
                    >
                      <FileText className="w-4 h-4 text-[#71717a]" />
                      <span className="truncate max-w-[180px] font-medium">
                        {att.name}
                      </span>
                    </div>
                  )
                )}
              </div>
            )}

            {message.content.trim().length > 0 && (
              <div className="max-w-[84%] sm:max-w-[72%] rounded-[28px] bg-[#f1f1f4] dark:bg-[#1a1a1f] border border-black/[0.06] dark:border-white/[0.07] px-4.5 py-3 text-[15px] leading-[1.55] text-[#09090b] dark:text-[#f4f4f5] whitespace-pre-wrap break-words">
                {message.content}
              </div>
            )}

            <div className="flex items-center gap-1 mt-1 opacity-75 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <button
                type="button"
                onClick={handleCopy}
                className="w-8 h-8 flex items-center justify-center rounded-full text-[#71717a] dark:text-[#a1a1aa] hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer"
                title={copied ? t.copied : t.copy}
                aria-label={t.copy}
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-[#09090b] dark:text-white" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="w-8 h-8 flex items-center justify-center rounded-full text-[#71717a] dark:text-[#a1a1aa] hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer"
                title={t.edit}
                aria-label={t.edit}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const hasThought = Boolean(
    message.thought && message.thought.trim().length > 0
  );
  const hasFiles = Boolean(message.files && message.files.length > 0);
  const isWaitingFirstToken =
    isStreamingThis &&
    !message.content &&
    !hasThought &&
    !message.generatedImage &&
    !hasFiles &&
    !streamingPendingFile;

  const handleDownloadZip = async () => {
    if (!message.files || message.files.length === 0 || isBundlingZip) return;
    setIsBundlingZip(true);
    setZipError(null);
    try {
      const headers = await getAuthHeaders();
      const firstRoot = message.files[0]?.filename.includes("/")
        ? message.files[0].filename.split("/")[0]
        : "vnneo-project";
      const res = await fetch(apiUrl("/api/files/bundle"), {
        method: "POST",
        headers,
        body: JSON.stringify({
          projectName: firstRoot,
          files: message.files.map((f) => ({
            path: f.filename,
            content: f.content,
          })),
        }),
      });
      if (!res.ok) {
        throw new Error(t.zipFailed);
      }
      const data = await parseJsonResponseSafely<{
        filename: string;
        mimeType: string;
        dataUrl: string;
      }>(res, "ZIP");
      await downloadFileSafely(data.filename, data.dataUrl, data.mimeType);
    } catch {
      setZipError(t.zipFailed);
    } finally {
      setIsBundlingZip(false);
    }
  };

  return (
    <div className={`group w-full mx-auto py-3.5 ${containerWidth}`}>
      <div className="flex items-start gap-3 sm:gap-4">
        <div className="w-7 h-7 flex items-center justify-center shrink-0 mt-0.5">
          <VNNeoEmblem className="w-5 h-5" />
        </div>

        <div className="flex-1 min-w-0">
          {hasThought && (
            <div className="mb-2.5">
              <button
                type="button"
                onClick={() => setThoughtOpen((prev) => !prev)}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 -ml-2 rounded-full text-[13px] font-medium text-[#71717a] dark:text-[#a1a1aa] hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                {thoughtOpen ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
                <span>
                  {isStreamingThis && !message.content
                    ? t.thinking
                    : t.thoughtProcess}
                </span>
              </button>
              {thoughtOpen && (
                <div className="mt-2 rounded-[28px] bg-[#f4f4f5] dark:bg-[#141417] border border-black/[0.08] dark:border-white/[0.08] px-4 py-3 text-[13px] leading-[1.55] text-[#52525b] dark:text-[#a1a1aa] whitespace-pre-wrap">
                  {message.thought}
                </div>
              )}
            </div>
          )}

          {isWaitingFirstToken ? (
            <div className="py-1.5 flex items-center gap-2 text-[13px] text-[#71717a]">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          ) : message.isError ? (
            <div className="rounded-[28px] bg-red-500/10 border border-red-500/25 px-4 py-3 text-[14px] text-red-700 dark:text-red-300">
              {message.content}
            </div>
          ) : (
            <>
              {message.content && (
                <MarkdownRenderer
                  content={message.content}
                  copyLabel={t.copyCode}
                  copiedLabel={t.copied}
                  previewLabel={t.preview}
                  onPreviewHtml={onPreviewHtml}
                />
              )}

              {isStreamingThis && streamingPendingFile && (
                <div className="mt-3 flex items-center gap-2.5 rounded-[28px] border border-black/10 dark:border-white/10 bg-[#f4f4f5] dark:bg-[#141417] px-4 py-3 text-[13px] text-[#3f3f46] dark:text-[#d4d4d8]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span className="truncate font-mono">
                    {t.preparingFilePrefix}: {streamingPendingFile}
                  </span>
                </div>
              )}

              {message.files && message.files.length > 0 && (
                <div className="mt-3 rounded-[28px] border border-black/[0.1] dark:border-white/[0.1] bg-[#f8f8fa] dark:bg-[#121215] overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 border-b border-black/[0.07] dark:border-white/[0.08] bg-[#f1f1f4] dark:bg-[#18181c]">
                    <div className="flex items-center gap-2 text-xs font-medium text-[#3f3f46] dark:text-[#d4d4d8]">
                      <FolderArchive className="w-4 h-4 text-[#71717a] shrink-0" />
                      <span className="tabular-nums">
                        {message.files.length} {t.attachedFilesCount}
                      </span>
                    </div>

                    {message.files.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadZip()}
                        disabled={isBundlingZip}
                        className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 py-1 rounded-full bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] text-xs font-medium hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isBundlingZip ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isBundlingZip ? t.buildingZip : t.downloadZip}
                        </span>
                      </button>
                    )}
                  </div>

                  {zipError && (
                    <div className="px-3.5 py-2 text-xs text-red-600 dark:text-red-400 border-b border-black/[0.06] dark:border-white/[0.08]">
                      {zipError}
                    </div>
                  )}

                  <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                    {message.files.map((file) => {
                      const isExpanded = expandedFileId === file.id;
                      const ext = (
                        file.filename.split(".").pop() || ""
                      ).toLowerCase();
                      const isApkBinary =
                        file.mimeType ===
                          "application/vnd.android.package-archive" ||
                        ext === "apk";
                      const isPreviewable =
                        !isApkBinary &&
                        (ext === "html" || ext === "htm" || ext === "svg");
                      const downloadBase =
                        file.filename.split("/").pop() || file.filename;
                      const downloadTarget = isApkBinary
                        ? apiUrl(file.content)
                        : file.content;

                      return (
                        <div key={file.id} className="flex flex-col">
                          <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {isApkBinary ? (
                                <Smartphone className="w-4 h-4 text-[#09090b] dark:text-[#f4f4f5] shrink-0" />
                              ) : (
                                <FileCode2 className="w-4 h-4 text-[#71717a] shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div
                                  className="text-[13px] font-mono font-medium text-[#09090b] dark:text-[#f4f4f5] truncate"
                                  title={file.filename}
                                >
                                  {file.filename}
                                </div>
                                <div className="text-[11.5px] text-[#71717a] tabular-nums">
                                  {isApkBinary
                                    ? `Android APK · ${formatByteSize(file.size)}`
                                    : `${file.language.toUpperCase()} · ${formatByteSize(file.size)}`}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {isPreviewable && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onPreviewHtml(
                                      file.content,
                                      ext === "svg" ? "svg" : "html"
                                    )
                                  }
                                  className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 rounded-full border border-black/[0.1] dark:border-white/[0.1] text-xs font-medium text-[#3f3f46] dark:text-[#d4d4d8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">
                                    {t.preview}
                                  </span>
                                </button>
                              )}

                              {!isApkBinary && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedFileId(
                                      isExpanded ? null : file.id
                                    )
                                  }
                                  className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 rounded-full border border-black/[0.1] dark:border-white/[0.1] text-xs font-medium text-[#3f3f46] dark:text-[#d4d4d8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <span>
                                    {isExpanded ? t.hideFile : t.viewFile}
                                  </span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  void downloadFileSafely(
                                    downloadBase,
                                    downloadTarget,
                                    file.mimeType
                                  )
                                }
                                className="inline-flex items-center gap-1 min-h-[34px] px-3.5 py-1 rounded-full bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] text-xs font-medium hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
                                title={`${t.downloadFile} ${downloadBase}`}
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>
                                  {isApkBinary
                                    ? t.apkDownloadBtn
                                    : t.downloadFile}
                                </span>
                              </button>
                            </div>
                          </div>

                          {isExpanded && !isApkBinary && (
                            <div className="max-h-[400px] overflow-y-auto px-3.5 py-2 border-t border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#0e0e11]">
                              <MarkdownRenderer
                                content={`\`\`\`${file.language}\n${file.content}\n\`\`\``}
                                copyLabel={t.copyCode}
                                copiedLabel={t.copied}
                                previewLabel={t.preview}
                                onPreviewHtml={onPreviewHtml}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {message.generatedImage &&
                (() => {
                  const activeImageUrl =
                    message.generatedImage.fullResolutionUrl ||
                    message.generatedImage.url;
                  const mimeMatch =
                    /^data:(image\/[a-zA-Z0-9.+-]+);base64,/.exec(
                      activeImageUrl
                    );
                  const imgMime = mimeMatch?.[1] || "image/png";
                  const imgExt =
                    imgMime === "image/jpeg"
                      ? "jpg"
                      : imgMime === "image/webp"
                        ? "webp"
                        : "png";

                  if (imageBroken) {
                    return (
                      <div className="mt-3 rounded-[28px] bg-red-500/10 border border-red-500/25 px-4 py-3 text-[13px] text-red-700 dark:text-red-300">
                        {t.imageInvalidError}
                      </div>
                    );
                  }

                  return (
                    <div className="mt-3 max-w-md rounded-[28px] overflow-hidden border border-black/[0.1] dark:border-white/[0.1] bg-[#f4f4f5] dark:bg-[#121215]">
                      <button
                        type="button"
                        onClick={() =>
                          onImageClick(
                            activeImageUrl,
                            message.generatedImage!.prompt
                          )
                        }
                        className="block w-full cursor-pointer"
                      >
                        <img
                          src={activeImageUrl}
                          alt={message.generatedImage.prompt}
                          className="w-full h-auto object-cover"
                          referrerPolicy="no-referrer"
                          onError={() => setImageBroken(true)}
                        />
                      </button>
                      <div className="flex items-center justify-between gap-2.5 px-4 py-2.5 bg-white dark:bg-[#18181b] border-t border-black/[0.07] dark:border-white/[0.08]">
                        <span className="text-xs text-[#71717a] dark:text-[#a1a1aa] truncate min-w-0">
                          {message.generatedImage.prompt}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onEditImage && (
                            <button
                              type="button"
                              onClick={() =>
                                onEditImage(
                                  activeImageUrl,
                                  message.generatedImage!.prompt
                                )
                              }
                              className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-full border border-black/[0.12] dark:border-white/[0.12] text-xs font-medium text-[#09090b] dark:text-[#e4e4e7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] shrink-0 whitespace-nowrap cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>{t.editImageBtn}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void downloadFileSafely(
                                `vn-neo-image-${Date.now()}.${imgExt}`,
                                activeImageUrl,
                                imgMime
                              )
                            }
                            className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] text-xs font-medium hover:opacity-90 shrink-0 whitespace-nowrap cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{t.downloadPhoto}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}
            </>
          )}

          {message.sources && message.sources.length > 0 && (
            <div className="mt-3.5 pt-3 border-t border-black/[0.07] dark:border-white/[0.07]">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#71717a] dark:text-[#a1a1aa] mb-2">
                <Globe className="w-3.5 h-3.5" />
                <span>{t.sources}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {message.sources.map((src, idx) => {
                  let hostname = src.uri;
                  try {
                    hostname = new URL(src.uri).hostname.replace(/^www\./, "");
                  } catch {
                    // keep uri
                  }
                  return (
                    <a
                      key={`${src.uri}-${idx}`}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#f3f3f5] dark:bg-[#18181b] border border-black/[0.06] dark:border-white/[0.07] hover:bg-[#e4e4e7] dark:hover:bg-[#222227] text-xs text-[#09090b] dark:text-[#e4e4e7] transition-colors max-w-[240px]"
                      title={src.title}
                    >
                      <span className="truncate font-medium">
                        {src.title || hostname}
                      </span>
                      <ExternalLink className="w-3 h-3 shrink-0 text-[#71717a]" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {!isStreamingThis &&
            (message.content.length > 0 ||
              Boolean(message.generatedImage) ||
              hasFiles) && (
              <div className="flex items-center gap-1 mt-2 -ml-1.5 text-[#71717a] dark:text-[#a1a1aa]">
                {message.content.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="w-9 h-9 flex items-center justify-center rounded-full hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer"
                      title={copied ? t.copied : t.copy}
                      aria-label={t.copy}
                    >
                      {copied ? (
                        <Check className="w-4 h-4 text-[#09090b] dark:text-white" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleReadAloud}
                      className={`w-9 h-9 flex items-center justify-center rounded-full hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer ${
                        voiceState === "playing"
                          ? "text-[#09090b] dark:text-white"
                          : ""
                      }`}
                      title={
                        voiceState === "loading"
                          ? t.loadingVoice
                          : voiceState === "playing"
                            ? t.stopReading
                            : t.readAloud
                      }
                      aria-label={t.readAloud}
                    >
                      {voiceState === "loading" ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : voiceState === "playing" ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onFeedback(
                      message.id,
                      message.feedback === "up" ? null : "up"
                    )
                  }
                  className={`w-9 h-9 flex items-center justify-center rounded-full hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer ${
                    message.feedback === "up"
                      ? "text-[#09090b] dark:text-white"
                      : ""
                  }`}
                  title={t.goodResponse}
                  aria-label={t.goodResponse}
                >
                  <ThumbsUp className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onFeedback(
                      message.id,
                      message.feedback === "down" ? null : "down"
                    )
                  }
                  className={`w-9 h-9 flex items-center justify-center rounded-full hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer ${
                    message.feedback === "down"
                      ? "text-[#09090b] dark:text-white"
                      : ""
                  }`}
                  title={t.badResponse}
                  aria-label={t.badResponse}
                >
                  <ThumbsDown className="w-4 h-4" />
                </button>

                {!message.generatedImage && (
                  <button
                    type="button"
                    onClick={() => onRegenerate(message.id)}
                    className="w-9 h-9 flex items-center justify-center rounded-full hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer"
                    title={t.regenerate}
                    aria-label={t.regenerate}
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
        </div>
      </div>
    </div>
  );
};
