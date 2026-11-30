import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import type {
  AppSettings,
  Attachment,
  ChatMessage,
  Conversation,
  GeneratedFile,
  GroundingSource,
  ModelMode,
  UserProfileInfo,
} from "../types/chat";
import {
  compressImageDataUrl,
  db,
  handleFirestoreError,
  OperationType,
} from "./firebase";

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: "dark",
  language: "id",
  layoutWidth: "standard",
  showSuggestions: true,
  showAdditionalModels: true,
  notifyResponses: "push",
  notifyTasks: "push",
  persona: "coding_pro",
  matureChatMode: true,
  memoryEnabled: true,
  memories: [],
  voicePreset: "rara_jkt",
  autoPlayVoice: false,
  improveModel: true,
  customInstructions: {
    enabled: true,
    aboutUser: "",
    responseStyle: "",
  },
};

const VALID_PERSONAS = new Set([
  "coding_pro",
  "jakarta_fun",
  "professional",
  "creative",
  "custom",
]);

function sanitizeSettingsPayload(settings: AppSettings) {
  return {
    theme: settings.theme,
    language: settings.language,
    layoutWidth: settings.layoutWidth,
    showSuggestions: Boolean(settings.showSuggestions),
    showAdditionalModels: Boolean(settings.showAdditionalModels),
    notifyResponses: settings.notifyResponses,
    notifyTasks: settings.notifyTasks,
    persona: VALID_PERSONAS.has(settings.persona)
      ? settings.persona
      : "coding_pro",
    matureChatMode: Boolean(settings.matureChatMode),
    memoryEnabled: Boolean(settings.memoryEnabled),
    memories: (settings.memories || [])
      .map((m) => String(m).trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 50),
    voicePreset: settings.voicePreset,
    autoPlayVoice: Boolean(settings.autoPlayVoice),
    improveModel: Boolean(settings.improveModel),
    customInstructions: {
      enabled: Boolean(settings.customInstructions?.enabled),
      aboutUser: String(settings.customInstructions?.aboutUser || "").slice(
        0,
        1500
      ),
      responseStyle: String(
        settings.customInstructions?.responseStyle || ""
      ).slice(0, 1500),
    },
  };
}

function toMillis(val: unknown, fallback: number): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === "number" && Number.isFinite(val)) return val;
  return fallback;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, "users", user.uid);
  const safeEmail = (user.email || "user@vn-neo.app").slice(0, 320);
  const safeDisplayName = (
    user.displayName ||
    safeEmail.split("@")[0] ||
    "User"
  ).slice(0, 120);
  const safePhotoURL = (user.photoURL || "").slice(0, 1024);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhotoURL,
        ...sanitizeSettingsPayload(DEFAULT_APP_SETTINGS),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      if (
        existing.email !== safeEmail ||
        existing.displayName !== safeDisplayName ||
        existing.photoURL !== safePhotoURL
      ) {
        await updateDoc(ref, {
          email: safeEmail,
          displayName: safeDisplayName,
          photoURL: safePhotoURL,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfileInfo, settings: AppSettings) => void
): () => void {
  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      const profile: UserProfileInfo = {
        uid,
        email: String(d.email || ""),
        displayName: String(d.displayName || ""),
        photoURL: String(d.photoURL || ""),
      };
      const settings: AppSettings = {
        ...DEFAULT_APP_SETTINGS,
        theme: d.theme || DEFAULT_APP_SETTINGS.theme,
        language: d.language || DEFAULT_APP_SETTINGS.language,
        layoutWidth: d.layoutWidth || DEFAULT_APP_SETTINGS.layoutWidth,
        showSuggestions:
          typeof d.showSuggestions === "boolean"
            ? d.showSuggestions
            : DEFAULT_APP_SETTINGS.showSuggestions,
        showAdditionalModels:
          typeof d.showAdditionalModels === "boolean"
            ? d.showAdditionalModels
            : DEFAULT_APP_SETTINGS.showAdditionalModels,
        notifyResponses:
          d.notifyResponses || DEFAULT_APP_SETTINGS.notifyResponses,
        notifyTasks: d.notifyTasks || DEFAULT_APP_SETTINGS.notifyTasks,
        persona: d.persona || DEFAULT_APP_SETTINGS.persona,
        matureChatMode:
          typeof d.matureChatMode === "boolean"
            ? d.matureChatMode
            : DEFAULT_APP_SETTINGS.matureChatMode,
        memoryEnabled:
          typeof d.memoryEnabled === "boolean"
            ? d.memoryEnabled
            : DEFAULT_APP_SETTINGS.memoryEnabled,
        memories: Array.isArray(d.memories) ? d.memories : [],
        voicePreset: d.voicePreset || DEFAULT_APP_SETTINGS.voicePreset,
        autoPlayVoice:
          typeof d.autoPlayVoice === "boolean"
            ? d.autoPlayVoice
            : DEFAULT_APP_SETTINGS.autoPlayVoice,
        improveModel:
          typeof d.improveModel === "boolean"
            ? d.improveModel
            : DEFAULT_APP_SETTINGS.improveModel,
        customInstructions: {
          enabled:
            typeof d.customInstructions?.enabled === "boolean"
              ? d.customInstructions.enabled
              : DEFAULT_APP_SETTINGS.customInstructions.enabled,
          aboutUser: String(d.customInstructions?.aboutUser || ""),
          responseStyle: String(d.customInstructions?.responseStyle || ""),
        },
      };
      onData(profile, settings);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function saveUserSettings(
  uid: string,
  settings: AppSettings
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);
  try {
    await updateDoc(ref, {
      ...sanitizeSettingsPayload(settings),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeConversations(
  uid: string,
  onData: (items: Omit<Conversation, "messages">[]) => void
): () => void {
  const path = `users/${uid}/conversations`;
  const q = query(collection(db, "users", uid, "conversations"), where("ownerId", "==", uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const sortOrder = typeof d.sortOrder === "number" ? d.sortOrder : Date.now();
        return {
          id: docSnap.id,
          title: String(d.title || "Obrolan baru"),
          pinned: Boolean(d.pinned),
          modelMode: (d.modelMode || "auto") as ModelMode,
          createdAt: toMillis(d.createdAt, sortOrder),
          updatedAt: sortOrder,
        };
      });
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeMessages(
  uid: string,
  convId: string,
  onData: (messages: ChatMessage[]) => void
): () => void {
  const path = `users/${uid}/conversations/${convId}/messages`;
  const q = query(
    collection(db, "users", uid, "conversations", convId, "messages"),
    where("ownerId", "==", uid)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ChatMessage[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const sortOrder = typeof d.sortOrder === "number" ? d.sortOrder : Date.now();
        const rawFeedback = d.feedback;
        const feedback: "up" | "down" | null =
          rawFeedback === "up" || rawFeedback === "down" ? rawFeedback : null;
        return {
          id: docSnap.id,
          role: d.role === "user" ? "user" : "assistant",
          content: String(d.content || ""),
          ...(typeof d.thought === "string" && d.thought
            ? { thought: d.thought }
            : {}),
          ...(Array.isArray(d.attachments) && d.attachments.length > 0
            ? { attachments: d.attachments as Attachment[] }
            : {}),
          ...(d.generatedImage
            ? {
                generatedImage: d.generatedImage as {
                  url: string;
                  prompt: string;
                  aspectRatio: string;
                },
              }
            : {}),
          ...(Array.isArray(d.files) && d.files.length > 0
            ? { files: d.files as GeneratedFile[] }
            : {}),
          ...(Array.isArray(d.sources) && d.sources.length > 0
            ? { sources: d.sources as GroundingSource[] }
            : {}),
          feedback,
          ...(typeof d.isError === "boolean" ? { isError: d.isError } : {}),
          createdAt: sortOrder,
        };
      });
      list.sort((a, b) => a.createdAt - b.createdAt);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createConversationDoc(
  uid: string,
  convId: string,
  title: string,
  modelMode: ModelMode,
  sortOrder: number
): Promise<void> {
  const path = `users/${uid}/conversations/${convId}`;
  const ref = doc(db, "users", uid, "conversations", convId);
  const safeTitle = title.trim().slice(0, 120) || "Obrolan baru";
  try {
    await setDoc(ref, {
      ownerId: uid,
      title: safeTitle,
      pinned: false,
      modelMode,
      sortOrder: Math.max(1, Math.floor(sortOrder)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateConversationField(
  uid: string,
  convId: string,
  patch:
    | { title: string }
    | { pinned: boolean }
    | { modelMode: ModelMode }
    | { sortOrder: number }
): Promise<void> {
  const path = `users/${uid}/conversations/${convId}`;
  const ref = doc(db, "users", uid, "conversations", convId);
  const sanitized: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if ("title" in patch) {
    sanitized.title = patch.title.trim().slice(0, 120) || "Obrolan baru";
  } else if ("pinned" in patch) {
    sanitized.pinned = Boolean(patch.pinned);
  } else if ("modelMode" in patch) {
    sanitized.modelMode = patch.modelMode;
  } else if ("sortOrder" in patch) {
    sanitized.sortOrder = Math.max(1, Math.floor(patch.sortOrder));
  }

  try {
    await updateDoc(ref, sanitized);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

async function sanitizeAttachmentsForFirestore(
  attachments?: Attachment[]
): Promise<Attachment[] | undefined> {
  if (!attachments || attachments.length === 0) return undefined;
  const sliced = attachments.slice(0, 6);
  const out: Attachment[] = [];
  for (const att of sliced) {
    const safeData =
      att.kind === "image"
        ? await compressImageDataUrl(att.data, 720, 220000)
        : String(att.data || "").slice(0, 40000);
    out.push({
      id: String(att.id || "").slice(0, 128),
      name: String(att.name || "file").slice(0, 200),
      mimeType: String(att.mimeType || "application/octet-stream").slice(0, 100),
      kind: att.kind === "image" ? "image" : "text",
      data: safeData,
      size: Math.max(0, Math.floor(Number(att.size) || 0)),
    });
  }
  return out;
}

function sanitizeFilesForFirestore(
  files?: GeneratedFile[]
): GeneratedFile[] | undefined {
  if (!files || files.length === 0) return undefined;
  const sliced = files.slice(0, 15);
  const out: GeneratedFile[] = [];
  let totalChars = 0;
  for (const f of sliced) {
    const content = String(f.content || "").slice(0, 60000);
    if (totalChars + content.length > 520000) break;
    totalChars += content.length;
    out.push({
      id: String(f.id || f.filename || "file").slice(0, 200),
      filename: String(f.filename || "file.txt").slice(0, 200) || "file.txt",
      language: String(f.language || "text").slice(0, 50),
      mimeType: String(f.mimeType || "text/plain").slice(0, 100),
      content,
      size: Math.max(0, Math.floor(Number(f.size) || content.length)),
    });
  }
  return out.length > 0 ? out : undefined;
}

export async function createMessageDoc(
  uid: string,
  convId: string,
  msg: ChatMessage
): Promise<void> {
  const path = `users/${uid}/conversations/${convId}/messages/${msg.id}`;
  const ref = doc(db, "users", uid, "conversations", convId, "messages", msg.id);
  const sanitizedAttachments = await sanitizeAttachmentsForFirestore(
    msg.attachments
  );
  const sanitizedFiles = sanitizeFilesForFirestore(msg.files);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    conversationId: convId,
    role: msg.role,
    content: String(msg.content || "").slice(0, 60000),
    sortOrder: Math.max(1, Math.floor(msg.createdAt || Date.now())),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (msg.thought) {
    payload.thought = msg.thought.slice(0, 30000);
  }
  if (sanitizedAttachments && sanitizedAttachments.length > 0) {
    payload.attachments = sanitizedAttachments;
  }
  if (sanitizedFiles && sanitizedFiles.length > 0) {
    payload.files = sanitizedFiles;
  }
  if (msg.generatedImage) {
    const safeImgUrl = await compressImageDataUrl(
      msg.generatedImage.url,
      1280,
      520000
    );
    payload.generatedImage = {
      url: safeImgUrl,
      prompt: String(msg.generatedImage.prompt || "").slice(0, 2000),
      aspectRatio: String(msg.generatedImage.aspectRatio || "1:1").slice(0, 20),
    };
  }
  if (msg.sources && msg.sources.length > 0) {
    payload.sources = msg.sources.slice(0, 20).map((s) => ({
      title: String(s.title || "").slice(0, 300),
      uri: String(s.uri || "").slice(0, 1024),
    }));
  }
  if (msg.feedback === "up" || msg.feedback === "down") {
    payload.feedback = msg.feedback;
  }
  if (typeof msg.isError === "boolean") {
    payload.isError = msg.isError;
  }

  try {
    await setDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMessageContent(
  uid: string,
  convId: string,
  msgId: string,
  content: string
): Promise<void> {
  const path = `users/${uid}/conversations/${convId}/messages/${msgId}`;
  const ref = doc(db, "users", uid, "conversations", convId, "messages", msgId);
  try {
    await updateDoc(ref, {
      content: String(content || "").slice(0, 60000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMessageResult(
  uid: string,
  convId: string,
  msgId: string,
  data: {
    content: string;
    thought?: string;
    generatedImage?: { url: string; prompt: string; aspectRatio: string };
    files?: GeneratedFile[];
    sources?: GroundingSource[];
    isError?: boolean;
  }
): Promise<void> {
  const path = `users/${uid}/conversations/${convId}/messages/${msgId}`;
  const ref = doc(db, "users", uid, "conversations", convId, "messages", msgId);
  const sanitizedFiles = sanitizeFilesForFirestore(data.files);
  const payload: Record<string, unknown> = {
    content: String(data.content || "").slice(0, 60000),
    updatedAt: serverTimestamp(),
  };
  if (typeof data.thought === "string" && data.thought.length > 0) {
    payload.thought = data.thought.slice(0, 30000);
  }
  if (sanitizedFiles && sanitizedFiles.length > 0) {
    payload.files = sanitizedFiles;
  }
  if (data.generatedImage) {
    const safeImgUrl = await compressImageDataUrl(
      data.generatedImage.url,
      1280,
      520000
    );
    payload.generatedImage = {
      url: safeImgUrl,
      prompt: String(data.generatedImage.prompt || "").slice(0, 2000),
      aspectRatio: String(data.generatedImage.aspectRatio || "1:1").slice(0, 20),
    };
  }
  if (data.sources && data.sources.length > 0) {
    payload.sources = data.sources.slice(0, 20).map((s) => ({
      title: String(s.title || "").slice(0, 300),
      uri: String(s.uri || "").slice(0, 1024),
    }));
  }
  if (typeof data.isError === "boolean") {
    payload.isError = data.isError;
  }

  try {
    await updateDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMessageFeedback(
  uid: string,
  convId: string,
  msgId: string,
  feedback: "up" | "down" | null
): Promise<void> {
  const path = `users/${uid}/conversations/${convId}/messages/${msgId}`;
  const ref = doc(db, "users", uid, "conversations", convId, "messages", msgId);
  try {
    await updateDoc(ref, {
      feedback: feedback || "none",
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteMessageDocs(
  uid: string,
  convId: string,
  msgIds: string[]
): Promise<void> {
  if (msgIds.length === 0) return;
  const path = `users/${uid}/conversations/${convId}/messages`;
  try {
    const batch = writeBatch(db);
    for (const id of msgIds) {
      batch.delete(
        doc(db, "users", uid, "conversations", convId, "messages", id)
      );
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteConversationWithMessages(
  uid: string,
  convId: string
): Promise<void> {
  const path = `users/${uid}/conversations/${convId}`;
  try {
    const msgsSnap = await getDocs(
      query(
        collection(db, "users", uid, "conversations", convId, "messages"),
        where("ownerId", "==", uid)
      )
    );
    const batch = writeBatch(db);
    msgsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, "users", uid, "conversations", convId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function clearAllUserConversations(uid: string): Promise<void> {
  const path = `users/${uid}/conversations`;
  try {
    const convsSnap = await getDocs(
      query(
        collection(db, "users", uid, "conversations"),
        where("ownerId", "==", uid)
      )
    );
    for (const convDoc of convsSnap.docs) {
      await deleteConversationWithMessages(uid, convDoc.id);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchAllConversationsForExport(
  uid: string
): Promise<Conversation[]> {
  const path = `users/${uid}/conversations`;
  try {
    const convsSnap = await getDocs(
      query(
        collection(db, "users", uid, "conversations"),
        where("ownerId", "==", uid)
      )
    );
    const results: Conversation[] = [];
    for (const convDoc of convsSnap.docs) {
      const d = convDoc.data();
      const sortOrder =
        typeof d.sortOrder === "number" ? d.sortOrder : Date.now();
      const msgsSnap = await getDocs(
        query(
          collection(
            db,
            "users",
            uid,
            "conversations",
            convDoc.id,
            "messages"
          ),
          where("ownerId", "==", uid)
        )
      );
      const msgs: ChatMessage[] = msgsSnap.docs
        .map((m) => {
          const md = m.data();
          const mOrder =
            typeof md.sortOrder === "number" ? md.sortOrder : Date.now();
          return {
            id: m.id,
            role: md.role === "user" ? ("user" as const) : ("assistant" as const),
            content: String(md.content || ""),
            ...(typeof md.thought === "string" && md.thought
              ? { thought: md.thought }
              : {}),
            ...(Array.isArray(md.attachments)
              ? { attachments: md.attachments as Attachment[] }
              : {}),
            ...(md.generatedImage
              ? {
                  generatedImage: md.generatedImage as {
                    url: string;
                    prompt: string;
                    aspectRatio: string;
                  },
                }
              : {}),
            ...(Array.isArray(md.files) && md.files.length > 0
              ? { files: md.files as GeneratedFile[] }
              : {}),
            ...(Array.isArray(md.sources)
              ? { sources: md.sources as GroundingSource[] }
              : {}),
            feedback:
              md.feedback === "up" || md.feedback === "down"
                ? (md.feedback as "up" | "down")
                : null,
            ...(typeof md.isError === "boolean"
              ? { isError: md.isError }
              : {}),
            createdAt: mOrder,
          };
        })
        .sort((a, b) => a.createdAt - b.createdAt);

      results.push({
        id: convDoc.id,
        title: String(d.title || "Obrolan baru"),
        pinned: Boolean(d.pinned),
        modelMode: (d.modelMode || "auto") as ModelMode,
        messages: msgs,
        createdAt: toMillis(d.createdAt, sortOrder),
        updatedAt: sortOrder,
      });
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function deleteConvHelper(
  uid: string,
  convId: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, "users", uid, "conversations", convId));
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.DELETE,
      `users/${uid}/conversations/${convId}`
    );
  }
}
