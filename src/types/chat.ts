export type ModelMode = "auto" | "reasoning" | "fast";

export type ThemeMode = "system" | "light" | "dark";

export type LanguageMode = "id" | "en";

export type PersonaPreset = "jakarta_fun" | "coding_pro" | "professional" | "creative" | "custom";

export type VoicePreset = "rara_jkt" | "nadia_chill" | "bintang_bright";

export type LayoutWidth = "standard" | "full";

export type NotificationPref = "push" | "none";

export interface UserProfileInfo {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  kind: "image" | "text";
  data: string;
  size: number;
}

export interface GeneratedImage {
  url: string;
  prompt: string;
  aspectRatio: string;
  fullResolutionUrl?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface GeneratedFile {
  id: string;
  filename: string;
  language: string;
  mimeType: string;
  content: string;
  size: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thought?: string;
  attachments?: Attachment[];
  generatedImage?: GeneratedImage;
  files?: GeneratedFile[];
  sources?: GroundingSource[];
  feedback?: "up" | "down" | null;
  isError?: boolean;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  pinned?: boolean;
  isTemporary?: boolean;
  modelMode: ModelMode;
  createdAt: number;
  updatedAt: number;
}

export interface CustomInstructions {
  enabled: boolean;
  aboutUser: string;
  responseStyle: string;
}

export interface AppSettings {
  theme: ThemeMode;
  language: LanguageMode;
  layoutWidth: LayoutWidth;
  showSuggestions: boolean;
  showAdditionalModels: boolean;
  notifyResponses: NotificationPref;
  notifyTasks: NotificationPref;
  persona: PersonaPreset;
  matureChatMode: boolean;
  memoryEnabled: boolean;
  memories: string[];
  voicePreset: VoicePreset;
  autoPlayVoice: boolean;
  improveModel: boolean;
  customInstructions: CustomInstructions;
}
