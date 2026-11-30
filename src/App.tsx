import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import type { User } from "firebase/auth";
import { getRedirectResult, onAuthStateChanged, signOut } from "firebase/auth";
import { AnimatePresence } from "motion/react";
import {
  ChevronDown,
  Check,
  Share,
  Sun,
  Moon,
  ArrowDown,
  Camera,
  Code2,
  Globe,
  Sparkles,
  Zap,
  Brain,
  Settings,
  Cpu,
} from "lucide-react";
import type {
  AppSettings,
  Attachment,
  ChatMessage,
  Conversation,
  GeneratedFile,
  GroundingSource,
  LanguageMode,
  ModelMode,
  UserProfileInfo,
} from "./types/chat";
import { getT } from "./utils/i18n";
import { extractGeneratedFiles } from "./utils/fileParser";
import { auth, getAuthHeaders } from "./lib/firebase";
import { apiUrl, parseJsonResponseSafely } from "./lib/api";
import { downloadFileSafely, shareTextSafely } from "./utils/nativeBridge";
import {
  playVoiceWithFallback,
  type ActiveSpeechHandle,
} from "./utils/speechPlayer";
import {
  clearAllUserConversations,
  createConversationDoc,
  createMessageDoc,
  DEFAULT_APP_SETTINGS,
  deleteConversationWithMessages,
  deleteMessageDocs,
  ensureUserProfile,
  fetchAllConversationsForExport,
  saveUserSettings,
  subscribeConversations,
  subscribeMessages,
  subscribeUserProfile,
  updateConversationField,
  updateMessageContent,
  updateMessageFeedback,
  updateMessageResult,
} from "./lib/firestoreStore";
import { AuthPage } from "./components/AuthPage";
import { SplashScreen } from "./components/SplashScreen";
import { Sidebar } from "./components/Sidebar";
import { Composer } from "./components/Composer";
import { MessageItem } from "./components/MessageItem";
import { SearchView } from "./components/SearchView";
import { SettingsView, type SettingsTab } from "./components/SettingsView";
import { CodePreviewView, ImageLightbox } from "./components/Overlays";
import {
  NewChatIcon,
  SidebarIcon,
  TempChatIcon,
  VNNeoEmblem,
} from "./components/ChatLogo";

function createId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function isPhotoRequest(text: string): boolean {
  const lower = text.toLowerCase().trim();
  if (
    /\b(apk|android studio|gradle|kode|code|script|html|css|javascript|python|lua|luau|c#|php|sql|flowchart|diagram|ui ux)\b/i.test(
      lower
    ) &&
    !/\b(wallpaper|foto|photo|ilustrasi|illustration|anime|potret|portrait)\b/i.test(
      lower
    )
  ) {
    return false;
  }
  return /^(buatkan|buatin|bikinin|bikin|buat|tolong buat|tolong buatin|tolong bikinin|generate|create|draw|make|lukis|gambarkan|gambar)\s+(sebuah\s+|satu\s+|suatu\s+)?(foto|gambar|image|photo|picture|ilustrasi|illustration|wallpaper|potret|portrait|lukisan|artwork|poster|karakter|avatar)\b/i.test(
    lower
  );
}

function isImageEditRequest(text: string): boolean {
  const lower = text.toLowerCase().trim();
  return /^(edit|ubah|ganti|hapus|hilangkan|perbaiki|tingkatkan|rombak|retouch|replace|change|remove|fix|enhance|modify|make|jadikan|buat|tambahkan|tambah)\b[\s\S]*(foto|gambar|image|photo|wallpaper|background|latar|baju|pakaian|wajah|pencahayaan|lighting|warna|objek|resolusi|kualitas)/i.test(
    lower
  );
}

async function verifyDecodedImage(
  dataUrl: string,
  invalidMessage: string
): Promise<{ width: number; height: number }> {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    throw new Error(invalidMessage);
  }
  return await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = async () => {
      try {
        if (typeof img.decode === "function") {
          await img.decode();
        }
      } catch {
        // decode() rejection means corrupt bitstream
        reject(new Error(invalidMessage));
        return;
      }
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        reject(new Error(invalidMessage));
        return;
      }
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => reject(new Error(invalidMessage));
    img.src = dataUrl;
  });
}

export default function App() {
  const [splashDone, setSplashDone] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [unverifiedUser, setUnverifiedUser] = useState<User | null>(null);
  const [profileReady, setProfileReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSplashDone(true), 780);
    return () => window.clearTimeout(timer);
  }, []);

  const [userProfile, setUserProfile] = useState<UserProfileInfo>({
    uid: "",
    email: "",
    displayName: "",
    photoURL: "",
  });

  const [convHeaders, setConvHeaders] = useState<
    Omit<Conversation, "messages">[]
  >([]);
  const [messagesByConv, setMessagesByConv] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [streamingDraft, setStreamingDraft] = useState<{
    msgId: string;
    content: string;
    thought: string;
    sources?: GroundingSource[];
    files?: GeneratedFile[];
  } | null>(null);
  const [streamingPendingFile, setStreamingPendingFile] = useState<string | null>(
    null
  );

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [activeId, setActiveId] = useState<string | null>(null);

  const [isTemporaryMode, setIsTemporaryMode] = useState(false);
  const [tempMessages, setTempMessages] = useState<ChatMessage[]>([]);

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [modelMode, setModelMode] = useState<ModelMode>("auto");
  const [useSearch, setUseSearch] = useState(false);
  const [useDeepThink, setUseDeepThink] = useState(false);
  const [usePhotoMode, setUsePhotoMode] = useState(false);
  const [photoAspectRatio, setPhotoAspectRatio] = useState("1:1");
  const [fullResImagesByMsg, setFullResImagesByMsg] = useState<
    Record<string, string>
  >({});

  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const autoSpeechRef = useRef<ActiveSpeechHandle | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [activeView, setActiveView] = useState<"chat" | "search" | "settings">(
    "chat"
  );
  const [settingsInitialTab, setSettingsInitialTab] =
    useState<SettingsTab>("general");
  const [previewCode, setPreviewCode] = useState<{
    code: string;
    lang: string;
  } | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    alt: string;
  } | null>(null);
  const [shareToast, setShareToast] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);

  const t = getT(settings.language);
  const isFullWidth = settings.layoutWidth === "full";

  // Firebase Auth listener & redirect sign-in handler (for mobile/APK WebViews)
  useEffect(() => {
    void getRedirectResult(auth).catch(() => {
      // ignore redirect completion errors if none pending
    });
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        setCurrentUser(null);
        setUnverifiedUser(null);
        setProfileReady(false);
        setConvHeaders([]);
        setMessagesByConv({});
        setActiveId(null);
        setAuthReady(true);
        return;
      }

      if (!fbUser.emailVerified) {
        setCurrentUser(null);
        setUnverifiedUser(fbUser);
        setProfileReady(false);
        setAuthReady(true);
        return;
      }

      setUnverifiedUser(null);
      setCurrentUser(fbUser);
      setUserProfile({
        uid: fbUser.uid,
        email: fbUser.email || "",
        displayName: fbUser.displayName || fbUser.email?.split("@")[0] || "",
        photoURL: fbUser.photoURL || "",
      });
      setAuthReady(true);
    });

    return () => unsub();
  }, []);

  // Firestore Subscriptions for authenticated verified user
  useEffect(() => {
    if (!currentUser || !currentUser.emailVerified) return;
    let cancelled = false;
    let unsubProfile: (() => void) | undefined;
    let unsubConvs: (() => void) | undefined;

    (async () => {
      await ensureUserProfile(currentUser);
      if (cancelled) return;

      unsubProfile = subscribeUserProfile(
        currentUser.uid,
        (prof, loadedSettings) => {
          setUserProfile(prof);
          setSettings(loadedSettings);
          setProfileReady(true);
        }
      );

      unsubConvs = subscribeConversations(currentUser.uid, (list) => {
        setConvHeaders(list);
      });
    })();

    return () => {
      cancelled = true;
      unsubProfile?.();
      unsubConvs?.();
    };
  }, [currentUser]);

  // Subscribe to messages of the currently selected conversation
  useEffect(() => {
    if (!currentUser || !activeId || isTemporaryMode) return;
    const unsub = subscribeMessages(currentUser.uid, activeId, (msgs) => {
      setMessagesByConv((prev) => ({
        ...prev,
        [activeId]: msgs,
      }));
    });
    return () => unsub();
  }, [currentUser, activeId, isTemporaryMode]);

  const handleVerifiedRefresh = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    const refreshed = auth.currentUser;
    if (refreshed.emailVerified) {
      setUnverifiedUser(null);
      setCurrentUser(refreshed);
      setUserProfile({
        uid: refreshed.uid,
        email: refreshed.email || "",
        displayName:
          refreshed.displayName || refreshed.email?.split("@")[0] || "",
        photoURL: refreshed.photoURL || "",
      });
    }
  }, []);

  const handleUpdateSettings = useCallback(
    (next: AppSettings) => {
      setSettings(next);
      if (currentUser && currentUser.emailVerified) {
        void saveUserSettings(currentUser.uid, next);
      }
    },
    [currentUser]
  );

  const handleSignOut = useCallback(async () => {
    abortControllerRef.current?.abort();
    setStreamingMsgId(null);
    setStreamingDraft(null);
    setIsTemporaryMode(false);
    setTempMessages([]);
    setActiveId(null);
    await signOut(auth);
  }, []);

  const [resolvedDark, setResolvedDark] = useState(true);
  useEffect(() => {
    const applyTheme = () => {
      const prefersDark = window.matchMedia(
        "(prefers-color-scheme: dark)"
      ).matches;
      const isDark =
        settings.theme === "dark" ||
        (settings.theme === "system" && prefersDark);
      document.documentElement.classList.toggle("dark", isDark);
      document.documentElement.style.backgroundColor = isDark
        ? "#0b0b0d"
        : "#fafafa";
      try {
        localStorage.setItem("vnneo_theme", settings.theme);
      } catch {
        // ignore storage errors
      }
      setResolvedDark(isDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute("content", isDark ? "#0b0b0d" : "#fafafa");
      }
    };

    applyTheme();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", applyTheme);
    return () => mq.removeEventListener("change", applyTheme);
  }, [settings.theme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setActiveView((prev) => (prev === "search" ? "chat" : "search"));
      }
      if (e.key === "Escape") {
        setModelMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const close = () => setModelMenuOpen(false);
    if (modelMenuOpen) {
      window.addEventListener("click", close);
      return () => window.removeEventListener("click", close);
    }
  }, [modelMenuOpen]);

  const conversations: Conversation[] = useMemo(
    () =>
      convHeaders.map((c) => ({
        ...c,
        messages: messagesByConv[c.id] || [],
      })),
    [convHeaders, messagesByConv]
  );

  const activeConversation = isTemporaryMode
    ? null
    : conversations.find((c) => c.id === activeId) || null;

  const baseMessages: ChatMessage[] = isTemporaryMode
    ? tempMessages
    : activeConversation?.messages || [];

  const currentMessages: ChatMessage[] = useMemo(() => {
    return baseMessages.map((m) => {
      const fullRes = fullResImagesByMsg[m.id];
      const withFullRes =
        fullRes && m.generatedImage
          ? {
              ...m,
              generatedImage: {
                ...m.generatedImage,
                fullResolutionUrl: fullRes,
              },
            }
          : m;

      if (!streamingDraft || m.id !== streamingDraft.msgId) {
        return withFullRes;
      }
      return {
        ...withFullRes,
        content: streamingDraft.content,
        thought: streamingDraft.thought || m.thought,
        sources: streamingDraft.sources || m.sources,
        files: streamingDraft.files || m.files,
      };
    });
  }, [baseMessages, streamingDraft, fullResImagesByMsg]);

  const isEmptyState = currentMessages.length === 0;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 90;
    setShowScrollBottom(distanceFromBottom > 180);
  };

  useEffect(() => {
    if (shouldAutoScrollRef.current) {
      scrollToBottom("auto");
    }
  }, [currentMessages, scrollToBottom]);

  const handleAddAttachments = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    const next: Attachment[] = [];

    for (const file of files) {
      const lowerName = file.name.toLowerCase();
      const isArchive =
        lowerName.endsWith(".zip") || lowerName.endsWith(".apk");
      const maxSize = isArchive ? 25 * 1024 * 1024 : 10 * 1024 * 1024;
      if (file.size > maxSize) continue;

      if (file.type.startsWith("image/")) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.readAsDataURL(file);
        });
        if (dataUrl) {
          next.push({
            id: createId(),
            name: file.name,
            mimeType: file.type,
            kind: "image",
            data: dataUrl,
            size: file.size,
          });
        }
      } else if (isArchive) {
        try {
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.readAsDataURL(file);
          });
          const headers = await getAuthHeaders();
          const res = await fetch(apiUrl("/api/files/inspect-archive"), {
            method: "POST",
            headers,
            body: JSON.stringify({
              filename: file.name,
              base64: dataUrl,
            }),
          });
          const inspected = await parseJsonResponseSafely<{
            summaryText?: string;
            error?: string;
          }>(res, "archive");
          if (res.ok && inspected.summaryText) {
            next.push({
              id: createId(),
              name: file.name,
              mimeType:
                file.type ||
                (lowerName.endsWith(".apk")
                  ? "application/vnd.android.package-archive"
                  : "application/zip"),
              kind: "text",
              data: inspected.summaryText.slice(0, 42000),
              size: file.size,
            });
          } else {
            next.push({
              id: createId(),
              name: file.name,
              mimeType: file.type || "application/octet-stream",
              kind: "text",
              data: `[Arsip ${file.name} (${file.size} bytes) gagal diekstrak: ${inspected.error || `HTTP ${res.status}`}]`,
              size: file.size,
            });
          }
        } catch (err: unknown) {
          next.push({
            id: createId(),
            name: file.name,
            mimeType: file.type || "application/octet-stream",
            kind: "text",
            data: `[Arsip ${file.name} gagal diperiksa: ${err instanceof Error ? err.message : "error"}]`,
            size: file.size,
          });
        }
      } else {
        const text = await file.text();
        next.push({
          id: createId(),
          name: file.name,
          mimeType: file.type || "text/plain",
          kind: "text",
          data: text.slice(0, 40000),
          size: file.size,
        });
      }
    }

    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next].slice(0, 6));
    }
  }, []);

  const handleRemoveAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const updateTempMessages = useCallback(
    (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
      setTempMessages(updater);
    },
    []
  );

  const generateAutoTitle = useCallback(
    async (convId: string, prompt: string) => {
      if (!currentUser) return;
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(apiUrl("/api/chat/title"), {
          method: "POST",
          headers,
          body: JSON.stringify({ prompt, language: settings.language }),
        });
        if (!res.ok) return;
        const data = await parseJsonResponseSafely<{ title?: string }>(
          res,
          "judul"
        );
        if (data.title) {
          await updateConversationField(currentUser.uid, convId, {
            title: data.title,
          });
        }
      } catch {
        // ignore
      }
    },
    [currentUser, settings.language]
  );

  const playAutoVoiceIfEnabled = useCallback(
    async (replyText: string) => {
      if (!settings.autoPlayVoice || !replyText.trim()) return;
      try {
        autoSpeechRef.current?.stop();
        autoSpeechRef.current = await playVoiceWithFallback({
          text: replyText,
          language: settings.language,
          voicePreset: settings.voicePreset,
          onEnd: () => {
            autoSpeechRef.current = null;
          },
        });
      } catch {
        autoSpeechRef.current = null;
      }
    },
    [settings.autoPlayVoice, settings.language, settings.voicePreset]
  );

  const runPhotoGeneration = useCallback(
    async (
      convId: string | null,
      isTemp: boolean,
      prompt: string,
      assistantMsgId: string,
      referenceAttachment?: Attachment,
      aspectRatioOverride?: string
    ) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setStreamingMsgId(assistantMsgId);

      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 95000);

      const isEdit = Boolean(referenceAttachment?.data);
      const statusMsg = isEdit ? t.photoEditingStatus : t.photoGeneratingStatus;
      if (isTemp) {
        updateTempMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, content: statusMsg } : m
          )
        );
      } else {
        setStreamingDraft({
          msgId: assistantMsgId,
          content: statusMsg,
          thought: "",
        });
      }

      try {
        const headers = await getAuthHeaders();
        const chosenRatio = aspectRatioOverride || photoAspectRatio || "1:1";
        const endpoint = isEdit ? "/api/image/edit" : "/api/image/generate";
        const res = await fetch(apiUrl(endpoint), {
          method: "POST",
          headers: {
            ...headers,
            Accept: "application/json",
          },
          body: JSON.stringify({
            prompt,
            aspectRatio: chosenRatio,
            ...(isEdit && referenceAttachment
              ? {
                  referenceImage: referenceAttachment.data,
                  referenceMimeType: referenceAttachment.mimeType,
                }
              : {}),
          }),
          signal: controller.signal,
        });

        const data = await parseJsonResponseSafely<{
          url?: string;
          prompt?: string;
          aspectRatio?: string;
          error?: string;
        }>(res, "generator gambar");

        if (!res.ok) {
          throw new Error(data.error || `Gagal memproses gambar (HTTP ${res.status}).`);
        }

        if (!data.url) {
          throw new Error(t.imageInvalidError);
        }

        // Real browser decode check BEFORE displaying or saving
        await verifyDecodedImage(data.url, t.imageInvalidError);

        setFullResImagesByMsg((prev) => ({
          ...prev,
          [assistantMsgId]: data.url!,
        }));

        const caption = isEdit ? t.photoEditedStatus : t.photoReadyStatus;
        const imgObj = {
          url: data.url,
          fullResolutionUrl: data.url,
          prompt: data.prompt || prompt,
          aspectRatio: data.aspectRatio || chosenRatio,
        };

        if (isTemp) {
          updateTempMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, content: caption, generatedImage: imgObj, isError: false }
                : m
            )
          );
        } else if (currentUser && convId) {
          await updateMessageResult(currentUser.uid, convId, assistantMsgId, {
            content: caption,
            generatedImage: {
              url: imgObj.url,
              prompt: imgObj.prompt,
              aspectRatio: imgObj.aspectRatio,
            },
            isError: false,
          });
        }
      } catch (err: unknown) {
        const isAbort = (err as { name?: string })?.name === "AbortError";
        if (!isAbort || timedOut) {
          const message = timedOut
            ? settings.language === "en"
              ? "Image generation timed out. Please try again."
              : "Pembuatan gambar melebihi batas waktu. Silakan coba lagi."
            : err instanceof TypeError
              ? settings.language === "en"
                ? "Network connection to image generator failed. Check your connection and try again."
                : "Koneksi ke server generator gambar gagal. Periksa jaringan lalu coba lagi."
              : err instanceof Error
                ? err.message
                : "Gagal membuat gambar.";
          if (isTemp) {
            updateTempMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: message, isError: true }
                  : m
              )
            );
          } else if (currentUser && convId) {
            await updateMessageResult(currentUser.uid, convId, assistantMsgId, {
              content: message,
              isError: true,
            });
          }
        }
      } finally {
        window.clearTimeout(timeoutId);
        setStreamingMsgId(null);
        setStreamingDraft(null);
        abortControllerRef.current = null;
      }
    },
    [
      currentUser,
      photoAspectRatio,
      settings.language,
      t.imageInvalidError,
      t.photoEditedStatus,
      t.photoEditingStatus,
      t.photoGeneratingStatus,
      t.photoReadyStatus,
      updateTempMessages,
    ]
  );

  const handleEditImageFromMessage = useCallback(
    (imageUrl: string, prompt: string) => {
      const mimeMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/.exec(imageUrl);
      const mimeType = mimeMatch?.[1] || "image/png";
      const ext =
        mimeType === "image/jpeg"
          ? "jpg"
          : mimeType === "image/webp"
            ? "webp"
            : "png";
      const att: Attachment = {
        id: createId(),
        name: `reference-${Date.now()}.${ext}`,
        mimeType,
        kind: "image",
        data: imageUrl,
        size: imageUrl.length,
      };
      setAttachments((prev) => [att, ...prev.filter((a) => a.kind !== "image")].slice(0, 6));
      setUsePhotoMode(true);
      if (!input.trim() && prompt) {
        setInput("");
      }
    },
    [input]
  );

  const streamResponse = useCallback(
    async (
      convId: string | null,
      isTemp: boolean,
      historyMessages: ChatMessage[],
      assistantMsgId: string,
      activeModel: ModelMode
    ) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setStreamingMsgId(assistantMsgId);
      shouldAutoScrollRef.current = true;

      let fullReply = "";
      let fullThought = "";
      let collectedSources: GroundingSource[] | undefined;

      try {
        const headers = await getAuthHeaders();
        const payloadMessages = historyMessages.map((m) => ({
          role: m.role,
          content: m.content,
          attachments: m.attachments?.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            kind: a.kind,
            data: a.data,
          })),
        }));

        const res = await fetch(apiUrl("/api/chat/stream"), {
          method: "POST",
          headers,
          body: JSON.stringify({
            messages: payloadMessages,
            modelMode: activeModel,
            useSearch,
            useDeepThink,
            persona: settings.persona,
            matureChatMode: settings.matureChatMode,
            memories: settings.memoryEnabled ? settings.memories : [],
            customInstructions: settings.customInstructions,
            language: settings.language,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          let errMsg = `Permintaan gagal (HTTP ${res.status}).`;
          try {
            const errJson = await parseJsonResponseSafely<{ error?: string }>(
              res,
              "chat"
            );
            if (errJson.error) errMsg = errJson.error;
          } catch (parseErr) {
            if (parseErr instanceof Error) errMsg = parseErr.message;
          }
          throw new Error(errMsg);
        }

        const respContentType = (
          res.headers.get("content-type") || ""
        ).toLowerCase();

        if (respContentType.includes("text/html")) {
          throw new Error(
            `Server mengembalikan halaman HTML bukan stream AI (HTTP ${res.status}). Periksa URL backend.`
          );
        }

        const applyParsedUi = (parsed: ReturnType<typeof extractGeneratedFiles>) => {
          setStreamingPendingFile(parsed.pendingFilename || null);
          const parsedFiles =
            parsed.files.length > 0 ? parsed.files : undefined;

          if (isTemp) {
            updateTempMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: parsed.displayContent,
                      thought: fullThought || undefined,
                      sources: collectedSources,
                      files: parsedFiles,
                    }
                  : m
              )
            );
          } else {
            setStreamingDraft({
              msgId: assistantMsgId,
              content: parsed.displayContent,
              thought: fullThought,
              sources: collectedSources,
              files: parsedFiles,
            });
          }
        };

        if (respContentType.includes("application/json")) {
          const jsonPayload = await parseJsonResponseSafely<{
            text?: string;
            content?: string;
            error?: string;
          }>(res, "chat");
          if (jsonPayload.error) {
            throw new Error(jsonPayload.error);
          }
          fullReply = jsonPayload.text || jsonPayload.content || "";
          applyParsedUi(extractGeneratedFiles(fullReply, false));
        } else {
          if (!res.body) {
            throw new Error("Server tidak mengirimkan body stream.");
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder("utf-8");
          let buffer = "";
          let streamTerminatedWithError = false;

          const handleSseLine = async (rawLine: string) => {
            const trimmed = rawLine.trim();
            if (!trimmed || trimmed.startsWith(":")) return;
            if (!trimmed.startsWith("data:")) return;
            const jsonStr = trimmed.slice(5).trim();
            if (!jsonStr || jsonStr === "[DONE]") return;

            let event: {
              type?: string;
              text?: string;
              sources?: GroundingSource[];
              error?: string;
            };
            try {
              event = JSON.parse(jsonStr) as typeof event;
            } catch {
              return;
            }

            if (event.type === "thought" && event.text) {
              fullThought += event.text;
              applyParsedUi(extractGeneratedFiles(fullReply, true));
            } else if (
              (event.type === "text" || event.type === "notice") &&
              event.text
            ) {
              fullReply += event.text;
              applyParsedUi(extractGeneratedFiles(fullReply, true));
            } else if (event.type === "sources" && event.sources) {
              collectedSources = event.sources;
              applyParsedUi(extractGeneratedFiles(fullReply, true));
            } else if (event.type === "error") {
              streamTerminatedWithError = true;
              const errMsg =
                event.error ||
                "Terjadi kesalahan saat memproses permintaan.";
              if (isTemp) {
                updateTempMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, content: errMsg, isError: true }
                      : m
                  )
                );
              } else if (currentUser && convId) {
                await updateMessageResult(
                  currentUser.uid,
                  convId,
                  assistantMsgId,
                  {
                    content: errMsg,
                    isError: true,
                  }
                );
              }
            }
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || "";

            for (const line of lines) {
              await handleSseLine(line);
              if (streamTerminatedWithError) return;
            }
          }

          buffer += decoder.decode();
          if (buffer.trim()) {
            await handleSseLine(buffer);
            if (streamTerminatedWithError) return;
          }
        }

        const finalParsed = extractGeneratedFiles(fullReply, false);

        if (
          !finalParsed.displayContent &&
          finalParsed.files.length === 0 &&
          !fullThought &&
          !finalParsed.apkBuildRequest
        ) {
          throw new Error(
            "Server tidak mengembalikan isi respons AI. Silakan coba kirim ulang."
          );
        }

        let finalFiles: GeneratedFile[] | undefined =
          finalParsed.files.length > 0 ? finalParsed.files : undefined;
        let finalContent =
          finalParsed.displayContent || (finalFiles ? t.filesReady : "");

        if (finalParsed.apkBuildRequest && finalParsed.files.length > 0) {
          const buildingNotice = finalContent
            ? `${finalContent}\n\n_${t.buildingApk}_`
            : t.buildingApk;
          if (isTemp) {
            updateTempMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: buildingNotice, files: finalFiles }
                  : m
              )
            );
          } else {
            setStreamingDraft({
              msgId: assistantMsgId,
              content: buildingNotice,
              thought: fullThought,
              sources: collectedSources,
              files: finalFiles,
            });
          }

          const buildRes = await fetch(apiUrl("/api/apk/build"), {
            method: "POST",
            headers,
            body: JSON.stringify({
              appName: finalParsed.apkBuildRequest.appName,
              packageName: finalParsed.apkBuildRequest.packageName,
              files: finalParsed.files.map((f) => ({
                path: f.filename,
                content: f.content,
              })),
            }),
            signal: controller.signal,
          });

          const buildData = await parseJsonResponseSafely<{
            artifactId?: string;
            filename?: string;
            mimeType?: string;
            sizeBytes?: number;
            downloadUrl?: string;
            error?: string;
            details?: string;
          }>(buildRes, "APK builder");

          if (!buildRes.ok || !buildData.downloadUrl) {
            throw new Error(
              buildData.error ||
                t.apkBuildFailed
            );
          }

          const apkEntry: GeneratedFile = {
            id: buildData.artifactId || createId(),
            filename: buildData.filename || "VNNEO_APP.apk",
            language: "apk",
            mimeType:
              buildData.mimeType || "application/vnd.android.package-archive",
            content: buildData.downloadUrl,
            size: Number(buildData.sizeBytes || 0),
          };
          finalFiles = [apkEntry];
          finalContent = finalParsed.displayContent || t.apkReady;
        }

        if (isTemp) {
          updateTempMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: finalContent,
                    files: finalFiles,
                    thought: fullThought || undefined,
                    sources: collectedSources,
                    isError: false,
                  }
                : m
            )
          );
        } else if (currentUser && convId) {
          await updateMessageResult(currentUser.uid, convId, assistantMsgId, {
            content: finalContent,
            files: finalFiles,
            thought: fullThought || undefined,
            sources: collectedSources,
            isError: false,
          });
        }

        if (finalContent) {
          void playAutoVoiceIfEnabled(finalContent);
        }
      } catch (err: unknown) {
        const abortParsed = extractGeneratedFiles(fullReply, false);
        const abortFiles =
          abortParsed.files.length > 0 ? abortParsed.files : undefined;
        const abortContent = abortParsed.displayContent;

        if ((err as { name?: string })?.name === "AbortError") {
          if (
            !isTemp &&
            currentUser &&
            convId &&
            (abortContent || abortFiles || fullThought)
          ) {
            await updateMessageResult(currentUser.uid, convId, assistantMsgId, {
              content: abortContent,
              files: abortFiles,
              thought: fullThought || undefined,
              sources: collectedSources,
              isError: false,
            });
          }
        } else {
          const message =
            err instanceof Error
              ? err.message
              : "Gagal terhubung ke server AI.";
          if (isTemp) {
            updateTempMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: abortContent || message,
                      files: abortFiles,
                      isError: !abortContent && !abortFiles,
                    }
                  : m
              )
            );
          } else if (currentUser && convId) {
            await updateMessageResult(currentUser.uid, convId, assistantMsgId, {
              content: abortContent || message,
              files: abortFiles,
              thought: fullThought || undefined,
              sources: collectedSources,
              isError: !abortContent && !abortFiles,
            });
          }
        }
      } finally {
        setStreamingMsgId(null);
        setStreamingDraft(null);
        setStreamingPendingFile(null);
        abortControllerRef.current = null;
      }
    },
    [
      currentUser,
      useSearch,
      useDeepThink,
      settings.persona,
      settings.matureChatMode,
      settings.memoryEnabled,
      settings.memories,
      settings.customInstructions,
      settings.language,
      t.filesReady,
      t.buildingApk,
      t.apkBuildFailed,
      t.apkReady,
      updateTempMessages,
      playAutoVoiceIfEnabled,
    ]
  );

  const handleStop = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleSendText = useCallback(
    async (overridePrompt?: string) => {
      if (streamingMsgId || !currentUser) return;
      const text = (overridePrompt ?? input).trim();
      const currentAttachments = overridePrompt ? [] : attachments;
      if (!text && currentAttachments.length === 0) return;

      if (!overridePrompt) {
        setInput("");
        setAttachments([]);
      }

      const firstImageAttachment = currentAttachments.find(
        (a) => a.kind === "image"
      );
      const hasTextAttachments = currentAttachments.some(
        (a) => a.kind === "text"
      );
      const shouldGeneratePhoto =
        !hasTextAttachments &&
        Boolean(text) &&
        (usePhotoMode ||
          (!firstImageAttachment && isPhotoRequest(text)) ||
          (Boolean(firstImageAttachment) && isImageEditRequest(text)));

      const now = Date.now();
      const userMsg: ChatMessage = {
        id: createId(),
        role: "user",
        content: text,
        attachments:
          currentAttachments.length > 0 ? currentAttachments : undefined,
        createdAt: now,
      };

      const assistantMsg: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: "",
        createdAt: now + 1,
      };

      if (isTemporaryMode) {
        const nextHistory = [...tempMessages, userMsg];
        setTempMessages([...nextHistory, assistantMsg]);
        if (shouldGeneratePhoto) {
          await runPhotoGeneration(
            null,
            true,
            text,
            assistantMsg.id,
            firstImageAttachment
          );
        } else {
          await streamResponse(
            null,
            true,
            nextHistory,
            assistantMsg.id,
            modelMode
          );
        }
        return;
      }

      let targetConvId = activeConversation?.id || null;
      let nextHistory: ChatMessage[] = [];
      let isFirstMessage = false;

      if (!targetConvId) {
        isFirstMessage = true;
        targetConvId = createId();
        const fallbackTitle =
          text.slice(0, 60) || currentAttachments[0]?.name || t.newChat;
        await createConversationDoc(
          currentUser.uid,
          targetConvId,
          fallbackTitle,
          modelMode,
          now
        );
        setActiveId(targetConvId);
        nextHistory = [userMsg];
      } else {
        const existing = activeConversation!.messages;
        isFirstMessage = existing.length === 0;
        nextHistory = [...existing, userMsg];
        await updateConversationField(currentUser.uid, targetConvId, {
          sortOrder: now,
        });
      }

      await createMessageDoc(currentUser.uid, targetConvId, userMsg);
      await createMessageDoc(currentUser.uid, targetConvId, assistantMsg);

      if (isFirstMessage && text) {
        void generateAutoTitle(targetConvId, text);
      }

      if (shouldGeneratePhoto) {
        await runPhotoGeneration(
          targetConvId,
          false,
          text,
          assistantMsg.id,
          firstImageAttachment
        );
      } else {
        await streamResponse(
          targetConvId,
          false,
          nextHistory,
          assistantMsg.id,
          modelMode
        );
      }
    },
    [
      streamingMsgId,
      currentUser,
      input,
      attachments,
      usePhotoMode,
      isTemporaryMode,
      tempMessages,
      activeConversation,
      modelMode,
      t.newChat,
      generateAutoTitle,
      runPhotoGeneration,
      streamResponse,
    ]
  );

  const handleEditUserMessage = useCallback(
    async (messageId: string, newContent: string) => {
      if (streamingMsgId || !currentUser) return;
      const idx = currentMessages.findIndex((m) => m.id === messageId);
      if (idx === -1) return;

      const updatedUserMsg: ChatMessage = {
        ...currentMessages[idx],
        content: newContent,
      };
      const truncatedHistory = [
        ...currentMessages.slice(0, idx),
        updatedUserMsg,
      ];
      const removedIds = currentMessages.slice(idx + 1).map((m) => m.id);
      const assistantMsg: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
      };

      const targetConvId = isTemporaryMode
        ? null
        : activeConversation?.id || null;

      if (isTemporaryMode) {
        updateTempMessages(() => [...truncatedHistory, assistantMsg]);
      } else if (targetConvId) {
        await updateMessageContent(
          currentUser.uid,
          targetConvId,
          messageId,
          newContent
        );
        await deleteMessageDocs(currentUser.uid, targetConvId, removedIds);
        await createMessageDoc(currentUser.uid, targetConvId, assistantMsg);
      }

      await streamResponse(
        targetConvId,
        isTemporaryMode,
        truncatedHistory,
        assistantMsg.id,
        modelMode
      );
    },
    [
      streamingMsgId,
      currentUser,
      currentMessages,
      isTemporaryMode,
      activeConversation,
      updateTempMessages,
      streamResponse,
      modelMode,
    ]
  );

  const handleRegenerate = useCallback(
    async (assistantMessageId: string) => {
      if (streamingMsgId || !currentUser) return;
      const idx = currentMessages.findIndex(
        (m) => m.id === assistantMessageId
      );
      if (idx === -1) return;

      const historyUpToPrompt = currentMessages.slice(0, idx);
      if (historyUpToPrompt.length === 0) return;

      const lastUser = historyUpToPrompt[historyUpToPrompt.length - 1];
      const lastUserImage = lastUser?.attachments?.find(
        (a) => a.kind === "image"
      );
      const wasPhoto =
        Boolean(currentMessages[idx].generatedImage) ||
        (lastUser?.role === "user" &&
          (isPhotoRequest(lastUser.content) ||
            (Boolean(lastUserImage) && isImageEditRequest(lastUser.content))));

      const removedIds = currentMessages.slice(idx).map((m) => m.id);
      const newAssistantMsg: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
      };

      const targetConvId = isTemporaryMode
        ? null
        : activeConversation?.id || null;

      if (isTemporaryMode) {
        updateTempMessages(() => [...historyUpToPrompt, newAssistantMsg]);
      } else if (targetConvId) {
        await deleteMessageDocs(currentUser.uid, targetConvId, removedIds);
        await createMessageDoc(currentUser.uid, targetConvId, newAssistantMsg);
      }

      if (wasPhoto && lastUser) {
        await runPhotoGeneration(
          targetConvId,
          isTemporaryMode,
          lastUser.content,
          newAssistantMsg.id,
          lastUserImage,
          currentMessages[idx].generatedImage?.aspectRatio
        );
      } else {
        await streamResponse(
          targetConvId,
          isTemporaryMode,
          historyUpToPrompt,
          newAssistantMsg.id,
          modelMode
        );
      }
    },
    [
      streamingMsgId,
      currentUser,
      currentMessages,
      isTemporaryMode,
      activeConversation,
      updateTempMessages,
      runPhotoGeneration,
      streamResponse,
      modelMode,
    ]
  );

  const handleFeedback = useCallback(
    (messageId: string, feedback: "up" | "down" | null) => {
      if (isTemporaryMode) {
        updateTempMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, feedback } : m))
        );
        return;
      }
      if (!currentUser || !activeConversation?.id) return;
      void updateMessageFeedback(
        currentUser.uid,
        activeConversation.id,
        messageId,
        feedback
      );
    },
    [currentUser, isTemporaryMode, activeConversation, updateTempMessages]
  );

  const handleNewChat = useCallback(() => {
    abortControllerRef.current?.abort();
    setStreamingMsgId(null);
    setStreamingDraft(null);
    setIsTemporaryMode(false);
    setTempMessages([]);
    setActiveId(null);
    setInput("");
    setAttachments([]);
    setActiveView("chat");
  }, []);

  const handleToggleTemporary = useCallback(() => {
    abortControllerRef.current?.abort();
    setStreamingMsgId(null);
    setStreamingDraft(null);
    setActiveView("chat");
    if (isTemporaryMode) {
      setIsTemporaryMode(false);
      setTempMessages([]);
    } else {
      setIsTemporaryMode(true);
      setTempMessages([]);
      setActiveId(null);
    }
  }, [isTemporaryMode]);

  const handleSelectConversation = useCallback((id: string) => {
    abortControllerRef.current?.abort();
    setStreamingMsgId(null);
    setStreamingDraft(null);
    setIsTemporaryMode(false);
    setTempMessages([]);
    setActiveId(id);
    setActiveView("chat");
  }, []);

  const handleRenameConversation = useCallback(
    (id: string, title: string) => {
      if (!currentUser) return;
      void updateConversationField(currentUser.uid, id, { title });
    },
    [currentUser]
  );

  const handleDeleteConversation = useCallback(
    (id: string) => {
      if (!currentUser) return;
      if (activeId === id) {
        setActiveId(null);
      }
      void deleteConversationWithMessages(currentUser.uid, id);
    },
    [currentUser, activeId]
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      if (!currentUser) return;
      const target = convHeaders.find((c) => c.id === id);
      if (!target) return;
      void updateConversationField(currentUser.uid, id, {
        pinned: !target.pinned,
      });
    },
    [currentUser, convHeaders]
  );

  const handleExportConversation = useCallback(
    async (conv: Conversation) => {
      if (!currentUser) return;
      let msgs = conv.messages;
      if (msgs.length === 0) {
        const all = await fetchAllConversationsForExport(currentUser.uid);
        msgs = all.find((c) => c.id === conv.id)?.messages || [];
      }
      const md = [
        `# ${conv.title}`,
        "",
        ...msgs.map(
          (m) => `### ${m.role === "user" ? "User" : "VN NEO"}\n\n${m.content}\n`
        ),
      ].join("\n");

      const filename = `${conv.title.replace(/[^a-z0-9-_ ]/gi, "_") || "vn-neo-chat"}.md`;
      await downloadFileSafely(filename, md, "text/markdown;charset=utf-8");
    },
    [currentUser]
  );

  const handleShareActiveChat = useCallback(async () => {
    if (currentMessages.length === 0) return;
    const title = activeConversation?.title || t.tempChat;
    const text = [
      `# ${title}`,
      "",
      ...currentMessages.map(
        (m) => `${m.role === "user" ? "User" : "VN NEO"}:\n${m.content}`
      ),
    ].join("\n\n");
    const status = await shareTextSafely(title, text);
    if (status === "copied") {
      setShareToast(true);
      setTimeout(() => setShareToast(false), 2200);
    }
  }, [currentMessages, activeConversation, t.tempChat]);

  const handleExportAll = useCallback(async () => {
    if (!currentUser) return;
    const fullData = await fetchAllConversationsForExport(currentUser.uid);
    const filename = `vn-neo-history-${new Date().toISOString().slice(0, 10)}.json`;
    await downloadFileSafely(
      filename,
      JSON.stringify(fullData, null, 2),
      "application/json"
    );
  }, [currentUser]);

  const handleClearAllChats = useCallback(async () => {
    if (!currentUser) return;
    setActiveId(null);
    setMessagesByConv({});
    await clearAllUserConversations(currentUser.uid);
  }, [currentUser]);

  const toggleQuickTheme = () => {
    handleUpdateSettings({
      ...settings,
      theme: resolvedDark ? "light" : "dark",
    });
  };

  const isBooting =
    !splashDone ||
    !authReady ||
    (Boolean(currentUser && currentUser.emailVerified) && !profileReady);

  const bootStatusText = !authReady
    ? settings.language === "id"
      ? "Memeriksa sesi akun..."
      : "Checking account session..."
    : currentUser?.emailVerified && !profileReady
      ? settings.language === "id"
        ? "Memuat ruang kerja..."
        : "Loading workspace..."
      : undefined;

  if (!authReady) {
    return (
      <AnimatePresence>
        <SplashScreen statusText={bootStatusText} />
      </AnimatePresence>
    );
  }

  if (!currentUser || !currentUser.emailVerified) {
    return (
      <>
        <AnimatePresence>
          {isBooting && <SplashScreen statusText={bootStatusText} />}
        </AnimatePresence>
        <AuthPage
          language={settings.language}
          onChangeLanguage={(lang: LanguageMode) =>
            setSettings((prev) => ({ ...prev, language: lang }))
          }
          resolvedDark={resolvedDark}
          onToggleTheme={() =>
            setSettings((prev) => ({
              ...prev,
              theme: resolvedDark ? "light" : "dark",
            }))
          }
          unverifiedUser={unverifiedUser}
          onVerifiedRefresh={handleVerifiedRefresh}
        />
      </>
    );
  }

  if (!profileReady) {
    return (
      <AnimatePresence>
        <SplashScreen statusText={bootStatusText} />
      </AnimatePresence>
    );
  }

  const allModels: Array<{
    id: ModelMode;
    name: string;
    desc: string;
    Icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: "auto",
      name: t.models.auto.name,
      desc: t.models.auto.desc,
      Icon: Sparkles,
    },
    {
      id: "reasoning",
      name: t.models.reasoning.name,
      desc: t.models.reasoning.desc,
      Icon: Brain,
    },
    {
      id: "fast",
      name: t.models.fast.name,
      desc: t.models.fast.desc,
      Icon: Zap,
    },
  ];

  const modelOptions = settings.showAdditionalModels
    ? allModels
    : allModels.slice(0, 2);

  const currentModelMeta =
    modelOptions.find((m) => m.id === modelMode) || modelOptions[0];

  const suggestionIcons = [Camera, Code2, Globe];

  return (
    <div
      className="flex h-dvh w-screen overflow-hidden bg-[#fafafa] dark:bg-[#0b0b0d] text-[#09090b] dark:text-[#f4f4f5]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          void handleAddAttachments(e.dataTransfer.files);
        }
      }}
    >
      <Sidebar
        isOpen={sidebarOpen}
        onCloseMobile={() => {
          if (window.innerWidth < 768) setSidebarOpen(false);
        }}
        onToggleDesktop={() => setSidebarOpen((prev) => !prev)}
        conversations={conversations}
        activeId={activeId}
        isTemporaryMode={isTemporaryMode}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onToggleTemporary={handleToggleTemporary}
        onOpenSearch={() => setActiveView("search")}
        onOpenSettings={(tab = "general") => {
          setSettingsInitialTab(tab);
          setActiveView("settings");
        }}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onTogglePin={handleTogglePin}
        onExportConversation={(conv) => void handleExportConversation(conv)}
        settings={settings}
        resolvedDark={resolvedDark}
        onUpdateSettings={handleUpdateSettings}
        onSignOut={() => void handleSignOut()}
        userProfile={userProfile}
      />

      {activeView === "search" ? (
        <SearchView
          conversations={conversations}
          activeId={activeId}
          language={settings.language}
          onSelectConversation={handleSelectConversation}
          onBack={() => setActiveView("chat")}
        />
      ) : activeView === "settings" ? (
        <SettingsView
          initialTab={settingsInitialTab}
          settings={settings}
          modelMode={modelMode}
          onChangeModelMode={setModelMode}
          onUpdateSettings={handleUpdateSettings}
          onExportAll={() => void handleExportAll()}
          onClearAllChats={() => void handleClearAllChats()}
          userProfile={userProfile}
          onSignOut={() => void handleSignOut()}
          onBack={() => setActiveView("chat")}
        />
      ) : (
        <div className="flex-1 flex flex-col min-w-0 h-full relative">
          <header className="safe-top h-14 px-2.5 sm:px-4 border-b border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-2 shrink-0 z-20 bg-[#fafafa] dark:bg-[#0b0b0d]">
            <div className="flex items-center gap-1 min-w-0">
              {!sidebarOpen && (
                <>
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(true)}
                    className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
                    title="Open sidebar"
                    aria-label="Open sidebar"
                  >
                    <SidebarIcon className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNewChat}
                    className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
                    title={t.newChat}
                    aria-label={t.newChat}
                  >
                    <NewChatIcon className="w-5 h-5" />
                  </button>
                </>
              )}

              {sidebarOpen && (
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] md:hidden cursor-pointer shrink-0"
                  aria-label="Open menu"
                >
                  <SidebarIcon className="w-5 h-5" />
                </button>
              )}

              <div className="relative min-w-0">
                <button
                  type="button"
                  aria-expanded={modelMenuOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setModelMenuOpen((prev) => !prev);
                  }}
                  className="min-h-[40px] flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[15px] font-semibold text-[#09090b] dark:text-[#f4f4f5] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer whitespace-nowrap max-w-[180px] sm:max-w-none"
                >
                  <span className="truncate">{currentModelMeta.name}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#71717a] dark:text-[#a1a1aa] shrink-0 transition-transform duration-150 ${
                      modelMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {modelMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="vn-menu-enter absolute left-0 top-full mt-2 z-50 w-[min(312px,calc(100vw-24px))] rounded-[28px] bg-white dark:bg-[#18181b] border border-black/[0.12] dark:border-white/[0.12] shadow-md p-1.5 space-y-0.5"
                  >
                    {modelOptions.map(({ id, name, desc, Icon }) => {
                      const selected = modelMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            setModelMode(id);
                            setModelMenuOpen(false);
                          }}
                          className={`w-full min-h-[48px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[22px] text-left transition-colors cursor-pointer ${
                            selected
                              ? "bg-black/[0.06] dark:bg-white/[0.09]"
                              : "hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <Icon className="w-4 h-4 mt-0.5 text-[#71717a] dark:text-[#a1a1aa] shrink-0" />
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-medium text-[#09090b] dark:text-white">
                                {name}
                              </div>
                              <div className="text-[11.5px] text-[#71717a] dark:text-[#a1a1aa] leading-snug">
                                {desc}
                              </div>
                            </div>
                          </div>
                          {selected && (
                            <Check className="w-4 h-4 text-[#09090b] dark:text-[#f4f4f5] shrink-0" />
                          )}
                        </button>
                      );
                    })}

                    <div className="my-1 mx-2 border-t border-black/[0.07] dark:border-white/[0.07]" />

                    <button
                      type="button"
                      onClick={() => {
                        setModelMenuOpen(false);
                        setSettingsInitialTab("models");
                        setActiveView("settings");
                      }}
                      className="w-full min-h-[40px] flex items-center gap-2.5 px-3.5 py-2 rounded-full text-[12.5px] font-medium text-[#52525b] dark:text-[#a1a1aa] hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
                    >
                      <Cpu className="w-3.5 h-3.5 shrink-0" />
                      <span>{t.manageProvidersBtn}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {shareToast && (
                <span className="text-xs font-medium text-[#09090b] dark:text-[#f4f4f5] px-2">
                  {t.sharedCopied}
                </span>
              )}

              {!isEmptyState && (
                <button
                  type="button"
                  onClick={() => void handleShareActiveChat()}
                  className="min-h-[38px] flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[13px] font-medium text-[#09090b] dark:text-[#e4e4e7] border border-black/[0.1] dark:border-white/[0.1] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap"
                  title={t.shareChat}
                >
                  <Share className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t.shareChat}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleToggleTemporary}
                className={`w-10 h-10 flex items-center justify-center rounded-full transition-colors cursor-pointer shrink-0 ${
                  isTemporaryMode
                    ? "bg-[#09090b] text-white dark:bg-[#f4f4f5] dark:text-[#0b0b0d]"
                    : "text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                }`}
                title={t.tempChat}
                aria-label={t.tempChat}
              >
                <TempChatIcon
                  active={isTemporaryMode}
                  className="w-[18px] h-[18px]"
                />
              </button>

              <button
                type="button"
                onClick={toggleQuickTheme}
                className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
                title={resolvedDark ? t.themeLight : t.themeDark}
                aria-label={resolvedDark ? t.themeLight : t.themeDark}
              >
                {resolvedDark ? (
                  <Sun className="w-[18px] h-[18px]" />
                ) : (
                  <Moon className="w-[18px] h-[18px]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSettingsInitialTab("general");
                  setActiveView("settings");
                }}
                className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
                title={t.settings}
                aria-label={t.settings}
              >
                <Settings className="w-[18px] h-[18px]" />
              </button>
            </div>
          </header>

          {isEmptyState ? (
            <main className="flex-1 flex flex-col items-center justify-center px-4 pb-10 overflow-y-auto">
              <div
                className={`w-full flex flex-col items-center ${
                  isFullWidth ? "max-w-[1100px]" : "max-w-[768px]"
                }`}
              >
                {isTemporaryMode ? (
                  <div className="text-center mb-6 max-w-md">
                    <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#f1f1f4] dark:bg-[#18181b] border border-black/[0.08] dark:border-white/[0.09] mb-3">
                      <TempChatIcon
                        active
                        className="w-5 h-5 text-[#09090b] dark:text-[#f4f4f5]"
                      />
                    </div>
                    <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[#09090b] dark:text-[#f4f4f5]">
                      {t.tempChatActive}
                    </h1>
                    <p className="mt-2 text-sm text-[#71717a] dark:text-[#a1a1aa]">
                      {t.tempChatDesc}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center mb-5 sm:mb-6">
                    <VNNeoEmblem className="w-24 h-24 sm:w-28 sm:h-28 mb-2" />
                    <h1 className="text-2xl sm:text-[30px] font-semibold tracking-tight text-center text-[#09090b] dark:text-[#f4f4f5] text-balance">
                      {t.greeting}
                    </h1>
                  </div>
                )}

                <Composer
                  input={input}
                  onInputChange={setInput}
                  attachments={attachments}
                  onAddAttachments={(fl) => void handleAddAttachments(fl)}
                  onRemoveAttachment={handleRemoveAttachment}
                  useSearch={useSearch}
                  onToggleSearch={() => setUseSearch((prev) => !prev)}
                  useDeepThink={useDeepThink}
                  onToggleDeepThink={() => setUseDeepThink((prev) => !prev)}
                  usePhotoMode={usePhotoMode}
                  onTogglePhotoMode={() => setUsePhotoMode((prev) => !prev)}
                  photoAspectRatio={photoAspectRatio}
                  onPhotoAspectRatioChange={setPhotoAspectRatio}
                  isStreaming={Boolean(streamingMsgId)}
                  onSend={() => void handleSendText()}
                  onStop={handleStop}
                  language={settings.language}
                  fullWidth={isFullWidth}
                />

                {settings.showSuggestions && (
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full max-w-[768px]">
                    {t.suggestions.map((item, idx) => {
                      const Icon = suggestionIcons[idx % suggestionIcons.length];
                      return (
                        <button
                          key={item.title}
                          type="button"
                          onClick={() => void handleSendText(item.prompt)}
                          className="min-h-[52px] flex items-center gap-3 px-4 py-3 rounded-[28px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#141417] hover:bg-[#f1f1f4] dark:hover:bg-[#1b1b20] text-left transition-colors cursor-pointer"
                          title={item.subtitle}
                        >
                          <Icon className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[#09090b] dark:text-[#f4f4f5] truncate">
                              {item.title}
                            </div>
                            <div className="text-[11.5px] text-[#71717a] dark:text-[#a1a1aa] truncate">
                              {item.subtitle}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </main>
          ) : (
            <>
              <main
                ref={scrollContainerRef}
                onScroll={handleScroll}
                className="flex-1 overflow-y-auto pt-2 pb-10 relative"
              >
                {isTemporaryMode && (
                  <div className="max-w-[768px] mx-auto px-4 pb-2 text-center text-xs text-[#71717a] dark:text-[#a1a1aa]">
                    {t.tempChatActive} · {t.tempChatDesc}
                  </div>
                )}

                <div className="flex flex-col">
                  {currentMessages.map((msg) => (
                    <MessageItem
                      key={msg.id}
                      message={msg}
                      isStreamingThis={streamingMsgId === msg.id}
                      streamingPendingFile={
                        streamingMsgId === msg.id ? streamingPendingFile : null
                      }
                      language={settings.language}
                      voicePreset={settings.voicePreset}
                      fullWidth={isFullWidth}
                      onEditUserMessage={(id, txt) =>
                        void handleEditUserMessage(id, txt)
                      }
                      onRegenerate={(id) => void handleRegenerate(id)}
                      onFeedback={handleFeedback}
                      onPreviewHtml={(code, lang) =>
                        setPreviewCode({ code, lang })
                      }
                      onImageClick={(src, alt) =>
                        setLightboxImage({ src, alt })
                      }
                      onEditImage={handleEditImageFromMessage}
                    />
                  ))}
                </div>
              </main>

              <div className="safe-bottom relative px-3 sm:px-4 pt-1 pb-2 bg-[#fafafa] dark:bg-[#0b0b0d] shrink-0">
                {showScrollBottom && (
                  <button
                    type="button"
                    onClick={() => {
                      shouldAutoScrollRef.current = true;
                      scrollToBottom("smooth");
                    }}
                    className="absolute -top-12 left-1/2 -translate-x-1/2 w-10 h-10 rounded-full bg-white dark:bg-[#18181b] border border-black/[0.12] dark:border-white/[0.12] shadow-sm flex items-center justify-center text-[#09090b] dark:text-[#f4f4f5] hover:bg-[#f4f4f5] dark:hover:bg-[#222227] transition-colors cursor-pointer"
                    title={t.scrollToBottom}
                    aria-label={t.scrollToBottom}
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                )}

                <Composer
                  input={input}
                  onInputChange={setInput}
                  attachments={attachments}
                  onAddAttachments={(fl) => void handleAddAttachments(fl)}
                  onRemoveAttachment={handleRemoveAttachment}
                  useSearch={useSearch}
                  onToggleSearch={() => setUseSearch((prev) => !prev)}
                  useDeepThink={useDeepThink}
                  onToggleDeepThink={() => setUseDeepThink((prev) => !prev)}
                  usePhotoMode={usePhotoMode}
                  onTogglePhotoMode={() => setUsePhotoMode((prev) => !prev)}
                  photoAspectRatio={photoAspectRatio}
                  onPhotoAspectRatioChange={setPhotoAspectRatio}
                  isStreaming={Boolean(streamingMsgId)}
                  onSend={() => void handleSendText()}
                  onStop={handleStop}
                  language={settings.language}
                  autoFocus={false}
                  fullWidth={isFullWidth}
                />

                <p className="text-center text-[11.5px] text-[#71717a] mt-1.5 select-none">
                  {t.disclaimer}
                </p>
              </div>
            </>
          )}

          {isEmptyState && (
            <footer className="safe-bottom pb-2 text-center text-[11.5px] text-[#71717a] select-none shrink-0">
              {t.disclaimer}
            </footer>
          )}

          {isDragging && (
            <div className="absolute inset-0 z-50 bg-[#fafafa]/90 dark:bg-[#0b0b0d]/90 border-2 border-dashed border-black/25 dark:border-white/25 flex items-center justify-center pointer-events-none">
              <div className="text-sm font-medium text-[#09090b] dark:text-[#f4f4f5]">
                {t.attach}
              </div>
            </div>
          )}
        </div>
      )}

      <CodePreviewView
        preview={previewCode}
        onClose={() => setPreviewCode(null)}
        backLabel={t.back}
      />

      <ImageLightbox
        image={lightboxImage}
        backLabel={t.back}
        downloadLabel={t.downloadPhoto}
        editLabel={t.editImageBtn}
        onEditImage={handleEditImageFromMessage}
        onClose={() => setLightboxImage(null)}
      />
    </div>
  );
}
