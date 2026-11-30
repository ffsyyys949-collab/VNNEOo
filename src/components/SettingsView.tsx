import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bell,
  Check,
  Cpu,
  Database,
  Download,
  Loader2,
  Play,
  Plus,
  Settings,
  ShieldCheck,
  Square,
  Trash2,
  User,
  UserCog,
  Volume2,
} from "lucide-react";
import type {
  AppSettings,
  LanguageMode,
  LayoutWidth,
  ModelMode,
  NotificationPref,
  PersonaPreset,
  ThemeMode,
  UserProfileInfo,
  VoicePreset,
} from "../types/chat";
import { getT } from "../utils/i18n";
import { getAuthHeaders } from "../lib/firebase";
import {
  apiUrl,
  getSavedApiBaseUrl,
  parseJsonResponseSafely,
  setSavedApiBaseUrl,
} from "../lib/api";
import {
  playVoiceWithFallback,
  type ActiveSpeechHandle,
} from "../utils/speechPlayer";
import { ConfirmDialog, SegmentedControl, ToggleSwitch } from "./ui";

export type SettingsTab =
  | "general"
  | "models"
  | "notifications"
  | "personalization"
  | "speech"
  | "data"
  | "security"
  | "account";

interface ProviderCapabilities {
  text?: {
    primary?: { id: string; name: string; configured: boolean; models?: string[] };
    backup?: { id: string; name: string; configured: boolean; models?: string[] };
  };
  image?: {
    providers: Array<{ id: string; name: string; configured: boolean }>;
    hasConfiguredProvider: boolean;
  };
  apk?: {
    canBuildApk: boolean;
    activeBackend: string;
  };
}

interface SettingsViewProps {
  initialTab?: SettingsTab;
  settings: AppSettings;
  modelMode: ModelMode;
  onChangeModelMode: (mode: ModelMode) => void;
  onUpdateSettings: (next: AppSettings) => void;
  onExportAll: () => void;
  onClearAllChats: () => void;
  userProfile: UserProfileInfo;
  onSignOut: () => void;
  onBack: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  initialTab = "general",
  settings,
  modelMode,
  onChangeModelMode,
  onUpdateSettings,
  onExportAll,
  onClearAllChats,
  userProfile,
  onSignOut,
  onBack,
}) => {
  const t = getT(settings.language);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [aboutUser, setAboutUser] = useState(
    settings.customInstructions.aboutUser
  );
  const [responseStyle, setResponseStyle] = useState(
    settings.customInstructions.responseStyle
  );
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmSignOutOpen, setConfirmSignOutOpen] = useState(false);
  const [manageMemoryOpen, setManageMemoryOpen] = useState(false);
  const [newMemoryInput, setNewMemoryInput] = useState("");
  const [serverUrlDraft, setServerUrlDraft] = useState(() =>
    getSavedApiBaseUrl()
  );
  const [serverUrlSaved, setServerUrlSaved] = useState(false);
  const [voiceTestState, setVoiceTestState] = useState<
    "idle" | "loading" | "playing"
  >("idle");
  const [providerCaps, setProviderCaps] = useState<ProviderCapabilities | null>(
    null
  );
  const speechTestRef = useRef<ActiveSpeechHandle | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setAboutUser(settings.customInstructions.aboutUser);
    setResponseStyle(settings.customInstructions.responseStyle);
    setServerUrlDraft(getSavedApiBaseUrl());
  }, [settings]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmClearOpen && !confirmSignOutOpen) {
        onBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, confirmClearOpen, confirmSignOutOpen]);

  useEffect(() => {
    return () => {
      speechTestRef.current?.stop();
      speechTestRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (tab !== "models" || providerCaps) return;
    let cancelled = false;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(apiUrl("/api/ai/providers"), { headers });
        if (!res.ok) return;
        const data = await parseJsonResponseSafely<ProviderCapabilities>(
          res,
          "providers"
        );
        if (!cancelled) setProviderCaps(data);
      } catch {
        // ignore silent capability lookup error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, providerCaps]);

  const saveInstructions = () => {
    onUpdateSettings({
      ...settings,
      customInstructions: {
        ...settings.customInstructions,
        aboutUser,
        responseStyle,
      },
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleAddMemory = () => {
    const trimmed = newMemoryInput.trim();
    if (!trimmed) return;
    onUpdateSettings({
      ...settings,
      memories: [...settings.memories, trimmed],
    });
    setNewMemoryInput("");
  };

  const handleRemoveMemory = (idx: number) => {
    onUpdateSettings({
      ...settings,
      memories: settings.memories.filter((_, i) => i !== idx),
    });
  };

  const handleTestVoice = async () => {
    if (voiceTestState === "playing" && speechTestRef.current) {
      speechTestRef.current.stop();
      speechTestRef.current = null;
      setVoiceTestState("idle");
      return;
    }
    if (voiceTestState === "loading") return;

    const sampleText =
      settings.language === "en"
        ? "Hey! I'm Rara from VN NEO. Ready to chat anytime!"
        : "Hai! Kenalin aku Rara dari VN NEO, siap nemenin kamu ngobrol santai dan bantuin apa aja dengan cepet!";

    try {
      setVoiceTestState("loading");
      speechTestRef.current?.stop();
      const handle = await playVoiceWithFallback({
        text: sampleText,
        language: settings.language,
        voicePreset: settings.voicePreset,
        onStart: () => setVoiceTestState("playing"),
        onEnd: () => {
          speechTestRef.current = null;
          setVoiceTestState("idle");
        },
      });
      speechTestRef.current = handle;
    } catch {
      speechTestRef.current = null;
      setVoiceTestState("idle");
    }
  };

  const navItems: Array<{
    id: SettingsTab;
    label: string;
    Icon: React.FC<{ className?: string }>;
  }> = [
    { id: "general", label: t.general, Icon: Settings },
    { id: "models", label: t.modelsSection, Icon: Cpu },
    { id: "personalization", label: t.personalization, Icon: UserCog },
    { id: "speech", label: t.speechVoice, Icon: Volume2 },
    { id: "notifications", label: t.notifications, Icon: Bell },
    { id: "data", label: t.dataControls, Icon: Database },
    { id: "security", label: t.security, Icon: ShieldCheck },
    { id: "account", label: t.account, Icon: User },
  ];

  const availableModels: Array<{ id: ModelMode; name: string; desc: string }> = [
    { id: "auto", name: t.models.auto.name, desc: t.models.auto.desc },
    {
      id: "reasoning",
      name: t.models.reasoning.name,
      desc: t.models.reasoning.desc,
    },
    { id: "fast", name: t.models.fast.name, desc: t.models.fast.desc },
  ];

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-[#fafafa] dark:bg-[#0b0b0d] text-[#09090b] dark:text-[#f4f4f5]">
      {/* Sticky Integrated Header with Back Navigation */}
      <header className="safe-top h-14 px-3 sm:px-6 border-b border-black/[0.08] dark:border-white/[0.08] bg-[#fafafa] dark:bg-[#0b0b0d] flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onBack}
          className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#09090b] dark:hover:text-white transition-colors cursor-pointer shrink-0"
          aria-label={t.back}
          title={t.back}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-[16px] font-semibold tracking-tight truncate">
          {t.settings}
        </h1>
      </header>

      {/* Mobile Tab Strip (Integrated, scrollable) + Desktop Left Rail */}
      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        <nav
          aria-label={t.settings}
          className="md:w-56 px-3 py-2.5 md:py-4 border-b md:border-b-0 md:border-r border-black/[0.08] dark:border-white/[0.08] bg-[#f3f3f5]/60 dark:bg-[#101013] flex md:flex-col gap-1.5 overflow-x-auto no-scrollbar shrink-0"
        >
          {navItems.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`min-h-[40px] flex items-center gap-2.5 px-3.5 py-2 rounded-full text-[13.5px] whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                  active
                    ? "bg-white dark:bg-[#1e1e22] font-medium text-[#09090b] dark:text-[#f4f4f5] border border-black/[0.08] dark:border-white/[0.09]"
                    : "text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.04] dark:hover:bg-white/[0.05] border border-transparent"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Scrollable Settings Body */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-4 sm:py-6">
          <div className="max-w-[680px] divide-y divide-black/[0.07] dark:divide-white/[0.07] text-[14px]">
            {tab === "general" && (
              <>
                {/* Theme integrated selector */}
                <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="font-medium">{t.theme}</span>
                  <SegmentedControl<ThemeMode>
                    ariaLabel={t.theme}
                    value={settings.theme}
                    onChange={(theme) => onUpdateSettings({ ...settings, theme })}
                    options={[
                      { value: "system", label: t.themeSystem },
                      { value: "dark", label: t.themeDark },
                      { value: "light", label: t.themeLight },
                    ]}
                  />
                </div>

                {/* Language inline row list (replaces native select & giant popup) */}
                <div className="py-4 space-y-2.5">
                  <div className="font-medium">{t.language}</div>
                  <div className="rounded-[28px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#121215] p-1.5 space-y-1">
                    {(
                      [
                        { code: "id", label: "Bahasa Indonesia", meta: "Indonesia" },
                        { code: "en", label: "English", meta: "International" },
                      ] as Array<{ code: LanguageMode; label: string; meta: string }>
                    ).map((item) => {
                      const active = settings.language === item.code;
                      return (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ ...settings, language: item.code })
                          }
                          className={`w-full min-h-[46px] flex items-center justify-between px-4 py-2.5 rounded-full text-left transition-colors cursor-pointer ${
                            active
                              ? "bg-black/[0.05] dark:bg-white/[0.08]"
                              : "hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[13.5px] font-medium">
                              {item.label}
                            </span>
                            <span className="text-[12px] text-[#71717a]">
                              · {item.meta}
                            </span>
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-[#09090b] dark:text-[#f4f4f5] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Layout width integrated selector */}
                <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="font-medium">{t.layoutWidthLabel}</span>
                  <SegmentedControl<LayoutWidth>
                    ariaLabel={t.layoutWidthLabel}
                    value={settings.layoutWidth}
                    onChange={(layoutWidth) =>
                      onUpdateSettings({ ...settings, layoutWidth })
                    }
                    options={[
                      { value: "standard", label: t.layoutStandard },
                      { value: "full", label: t.layoutFull },
                    ]}
                  />
                </div>

                {/* Suggestions toggle */}
                <div className="py-4 flex items-center justify-between gap-4">
                  <span>{t.showSuggestionsLabel}</span>
                  <ToggleSwitch
                    checked={settings.showSuggestions}
                    onChange={() =>
                      onUpdateSettings({
                        ...settings,
                        showSuggestions: !settings.showSuggestions,
                      })
                    }
                    ariaLabel={t.showSuggestionsLabel}
                  />
                </div>

                {/* Additional models toggle */}
                <div className="py-4 flex items-center justify-between gap-4">
                  <span>{t.showAdditionalModelsLabel}</span>
                  <ToggleSwitch
                    checked={settings.showAdditionalModels}
                    onChange={() =>
                      onUpdateSettings({
                        ...settings,
                        showAdditionalModels: !settings.showAdditionalModels,
                      })
                    }
                    ariaLabel={t.showAdditionalModelsLabel}
                  />
                </div>

                {/* Delete all chats */}
                <div className="py-4 flex items-center justify-between gap-4">
                  <span>{t.deleteAllChatsLabel}</span>
                  <button
                    type="button"
                    onClick={() => setConfirmClearOpen(true)}
                    className="min-h-[38px] px-4 py-1.5 rounded-full text-[13px] font-medium bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer shrink-0"
                  >
                    {t.deleteAllBtn}
                  </button>
                </div>
              </>
            )}

            {tab === "models" && (
              <>
                <div className="py-4 space-y-2.5">
                  <div className="font-medium">{t.defaultModelLabel}</div>
                  <div className="rounded-[28px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#121215] p-1.5 space-y-1">
                    {availableModels.map((m) => {
                      const active = modelMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onChangeModelMode(m.id)}
                          className={`w-full min-h-[52px] flex items-center justify-between gap-3 px-4 py-2.5 rounded-[22px] text-left transition-colors cursor-pointer ${
                            active
                              ? "bg-black/[0.05] dark:bg-white/[0.08]"
                              : "hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-medium">
                              {m.name}
                            </div>
                            <div className="text-[12px] text-[#71717a] dark:text-[#a1a1aa]">
                              {m.desc}
                            </div>
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-[#09090b] dark:text-[#f4f4f5] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="py-4 space-y-2.5">
                  <div className="font-medium">{t.textProvidersLabel}</div>
                  <div className="rounded-[28px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#121215] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
                    {[
                      {
                        label:
                          providerCaps?.text?.primary?.name ||
                          "Google Gemini Free Tier",
                        role: t.providerPrimary,
                        ready: providerCaps?.text?.primary?.configured ?? true,
                      },
                      {
                        label:
                          providerCaps?.text?.backup?.name || "Groq Free Tier",
                        role: t.providerBackup,
                        ready: providerCaps?.text?.backup?.configured ?? false,
                      },
                    ].map((prov) => (
                      <div
                        key={prov.label}
                        className="flex items-center justify-between gap-3 px-4 py-3.5 text-[13px]"
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{prov.label}</div>
                          <div className="text-[11.5px] text-[#71717a]">
                            {prov.role}
                          </div>
                        </div>
                        <span className="text-[12px] text-[#52525b] dark:text-[#a1a1aa] shrink-0">
                          {prov.ready ? t.providerActive : t.providerStandby}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {providerCaps?.image && (
                  <div className="py-4 space-y-2.5">
                    <div className="font-medium">{t.imageProvidersLabel}</div>
                    <div className="rounded-[28px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#121215] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
                      {providerCaps.image.providers.map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]"
                        >
                          <span className="font-medium truncate">{p.name}</span>
                          <span className="text-[12px] text-[#52525b] dark:text-[#a1a1aa] shrink-0">
                            {p.configured ? t.providerActive : t.providerStandby}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {providerCaps?.apk && (
                  <div className="py-4 flex items-center justify-between gap-4 text-[13.5px]">
                    <span className="font-medium">{t.apkCompilerLabel}</span>
                    <span className="text-[12.5px] text-[#52525b] dark:text-[#a1a1aa]">
                      {providerCaps.apk.canBuildApk
                        ? providerCaps.apk.activeBackend
                        : t.providerStandby}
                    </span>
                  </div>
                )}
              </>
            )}

            {tab === "notifications" && (
              <>
                <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">{t.notifyResponsesLabel}</div>
                    <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                      {t.notifyResponsesDesc}
                    </p>
                  </div>
                  <SegmentedControl<NotificationPref>
                    ariaLabel={t.notifyResponsesLabel}
                    value={settings.notifyResponses}
                    onChange={(notifyResponses) =>
                      onUpdateSettings({ ...settings, notifyResponses })
                    }
                    options={[
                      { value: "push", label: t.notifyPush },
                      { value: "none", label: t.notifyNone },
                    ]}
                  />
                </div>

                <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">{t.notifyTasksLabel}</div>
                    <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                      {t.notifyTasksDesc}
                    </p>
                  </div>
                  <SegmentedControl<NotificationPref>
                    ariaLabel={t.notifyTasksLabel}
                    value={settings.notifyTasks}
                    onChange={(notifyTasks) =>
                      onUpdateSettings({ ...settings, notifyTasks })
                    }
                    options={[
                      { value: "push", label: t.notifyPush },
                      { value: "none", label: t.notifyNone },
                    ]}
                  />
                </div>
              </>
            )}

            {tab === "personalization" && (
              <>
                <div className="py-4 space-y-2.5">
                  <div className="font-medium">{t.personaLabel}</div>
                  <div className="rounded-[28px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#121215] p-1.5 space-y-1">
                    {(
                      [
                        "coding_pro",
                        "jakarta_fun",
                        "professional",
                        "creative",
                        "custom",
                      ] as PersonaPreset[]
                    ).map((pid) => {
                      const active = settings.persona === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ ...settings, persona: pid })
                          }
                          className={`w-full min-h-[50px] flex items-center justify-between gap-3 px-4 py-2.5 rounded-[22px] text-left transition-colors cursor-pointer ${
                            active
                              ? "bg-black/[0.05] dark:bg-white/[0.08]"
                              : "hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-medium">
                              {t.personas[pid].name}
                            </div>
                            <div className="text-[12px] text-[#71717a] dark:text-[#a1a1aa]">
                              {t.personas[pid].desc}
                            </div>
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-[#09090b] dark:text-[#f4f4f5] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="py-4 flex items-start justify-between gap-4">
                  <div>
                    <div className="font-medium">{t.matureModeLabel}</div>
                    <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                      {t.matureModeDesc}
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.matureChatMode}
                    onChange={() =>
                      onUpdateSettings({
                        ...settings,
                        matureChatMode: !settings.matureChatMode,
                      })
                    }
                    ariaLabel={t.matureModeLabel}
                  />
                </div>

                <div className="py-4 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="font-medium">
                        {t.customInstructionsLabel}
                      </div>
                      <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                        {t.customInstructionsDesc}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={settings.customInstructions.enabled}
                      onChange={() =>
                        onUpdateSettings({
                          ...settings,
                          customInstructions: {
                            ...settings.customInstructions,
                            enabled: !settings.customInstructions.enabled,
                          },
                        })
                      }
                      ariaLabel={t.customInstructionsLabel}
                    />
                  </div>

                  {settings.customInstructions.enabled && (
                    <div className="space-y-3 pt-1">
                      <div>
                        <label className="block text-[12px] font-medium text-[#52525b] dark:text-[#a1a1aa] mb-1">
                          {t.aboutUserLabel}
                        </label>
                        <textarea
                          rows={2}
                          value={aboutUser}
                          onChange={(e) => setAboutUser(e.target.value)}
                          placeholder={t.aboutUserPlaceholder}
                          className="w-full rounded-[24px] bg-white dark:bg-[#141417] border border-black/[0.1] dark:border-white/[0.1] px-4 py-3 text-[13px] focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                        />
                      </div>
                      <div>
                        <label className="block text-[12px] font-medium text-[#52525b] dark:text-[#a1a1aa] mb-1">
                          {t.responseStyleLabel}
                        </label>
                        <textarea
                          rows={2}
                          value={responseStyle}
                          onChange={(e) => setResponseStyle(e.target.value)}
                          placeholder={t.responseStylePlaceholder}
                          className="w-full rounded-[24px] bg-white dark:bg-[#141417] border border-black/[0.1] dark:border-white/[0.1] px-4 py-3 text-[13px] focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={saveInstructions}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[13px] font-medium bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] hover:opacity-90 cursor-pointer"
                        >
                          {savedNotice && <Check className="w-3.5 h-3.5" />}
                          <span>{savedNotice ? t.saved : t.saveSettings}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="py-4 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="font-medium">{t.memoryLabel}</div>
                      <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                        {t.memoryDesc}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={settings.memoryEnabled}
                      onChange={() =>
                        onUpdateSettings({
                          ...settings,
                          memoryEnabled: !settings.memoryEnabled,
                        })
                      }
                      ariaLabel={t.memoryLabel}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setManageMemoryOpen((prev) => !prev)}
                    className="min-h-[38px] px-4 py-1.5 rounded-full text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    {t.manageMemory} ({settings.memories.length})
                  </button>

                  {manageMemoryOpen && (
                    <div className="rounded-[28px] bg-white dark:bg-[#121215] border border-black/[0.09] dark:border-white/[0.09] p-3.5 space-y-2.5">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newMemoryInput}
                          onChange={(e) => setNewMemoryInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleAddMemory();
                          }}
                          placeholder={t.addMemoryPlaceholder}
                          className="flex-1 min-w-0 bg-[#fafafa] dark:bg-[#18181b] rounded-full px-4 py-2 text-[13px] border border-black/[0.1] dark:border-white/[0.1] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddMemory}
                          className="min-h-[38px] inline-flex items-center gap-1 px-4 py-1.5 rounded-full text-[13px] font-medium bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] cursor-pointer shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{t.addMemoryBtn}</span>
                        </button>
                      </div>
                      {settings.memories.length === 0 ? (
                        <div className="text-[12.5px] text-[#71717a] px-1">
                          {t.noMemory}
                        </div>
                      ) : (
                        <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                          {settings.memories.map((mem, idx) => (
                            <li
                              key={`${mem}-${idx}`}
                              className="flex items-center justify-between gap-2 text-[13px] py-2 px-1"
                            >
                              <span className="truncate">{mem}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveMemory(idx)}
                                className="w-8 h-8 flex items-center justify-center rounded-full text-[#71717a] hover:text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0"
                                aria-label="Delete memory"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "speech" && (
              <>
                <div className="py-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium">{t.voicePresetLabel}</span>
                    <button
                      type="button"
                      onClick={handleTestVoice}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12.5px] font-medium border border-black/[0.12] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                    >
                      {voiceTestState === "loading" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : voiceTestState === "playing" ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 fill-current" />
                      )}
                      <span>
                        {voiceTestState === "playing"
                          ? t.testingVoice
                          : t.testVoice}
                      </span>
                    </button>
                  </div>

                  <div className="rounded-[28px] border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#121215] p-1.5 space-y-1">
                    {(
                      ["rara_jkt", "nadia_chill", "bintang_bright"] as VoicePreset[]
                    ).map((vid) => {
                      const active = settings.voicePreset === vid;
                      return (
                        <button
                          key={vid}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ ...settings, voicePreset: vid })
                          }
                          className={`w-full min-h-[50px] flex items-center justify-between gap-3 px-4 py-2.5 rounded-[22px] text-left transition-colors cursor-pointer ${
                            active
                              ? "bg-black/[0.05] dark:bg-white/[0.08]"
                              : "hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-medium">
                              {t.voicePresets[vid].name}
                            </div>
                            <div className="text-[12px] text-[#71717a] dark:text-[#a1a1aa]">
                              {t.voicePresets[vid].desc}
                            </div>
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-[#09090b] dark:text-[#f4f4f5] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <span>{t.autoPlayVoiceLabel}</span>
                  <ToggleSwitch
                    checked={settings.autoPlayVoice}
                    onChange={() =>
                      onUpdateSettings({
                        ...settings,
                        autoPlayVoice: !settings.autoPlayVoice,
                      })
                    }
                    ariaLabel={t.autoPlayVoiceLabel}
                  />
                </div>
              </>
            )}

            {tab === "data" && (
              <>
                <div className="py-4 flex items-start justify-between gap-4">
                  <div>
                    <div className="font-medium">{t.improveModelLabel}</div>
                    <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                      {t.improveModelDesc}
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.improveModel}
                    onChange={() =>
                      onUpdateSettings({
                        ...settings,
                        improveModel: !settings.improveModel,
                      })
                    }
                    ariaLabel={t.improveModelLabel}
                  />
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <span>{t.exportAll}</span>
                  <button
                    type="button"
                    onClick={onExportAll}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t.exportBtn}</span>
                  </button>
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <span>{t.clearAll}</span>
                  <button
                    type="button"
                    onClick={() => setConfirmClearOpen(true)}
                    className="min-h-[38px] px-4 py-1.5 rounded-full text-[13px] font-medium bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer"
                  >
                    {t.delete}
                  </button>
                </div>
              </>
            )}

            {tab === "security" && (
              <>
                <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">{t.securitySessionLabel}</div>
                    <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                      {t.securitySessionDesc}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmSignOutOpen(true)}
                    className="min-h-[38px] px-4 py-1.5 rounded-full text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer shrink-0 self-start sm:self-auto"
                  >
                    {t.clearSessionBtn}
                  </button>
                </div>

                <div className="py-4 space-y-2.5">
                  <div>
                    <div className="font-medium">{t.serverUrlLabel}</div>
                    <p className="text-[12px] text-[#71717a] dark:text-[#a1a1aa] mt-0.5">
                      {t.serverUrlDesc}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="url"
                      value={serverUrlDraft}
                      onChange={(e) => setServerUrlDraft(e.target.value)}
                      placeholder={t.serverUrlPlaceholder}
                      className="flex-1 min-w-[180px] min-h-[40px] rounded-full bg-white dark:bg-[#141417] border border-black/[0.1] dark:border-white/[0.1] px-4 py-2 text-[13px] focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setSavedApiBaseUrl(serverUrlDraft);
                        setServerUrlSaved(true);
                        setTimeout(() => setServerUrlSaved(false), 1800);
                      }}
                      className="min-h-[40px] inline-flex items-center gap-1 px-4 py-2 rounded-full text-[13px] font-medium bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] hover:opacity-90 cursor-pointer"
                    >
                      {serverUrlSaved && <Check className="w-3.5 h-3.5" />}
                      <span>{serverUrlSaved ? t.saved : t.saveSettings}</span>
                    </button>
                    {serverUrlDraft && (
                      <button
                        type="button"
                        onClick={() => {
                          setServerUrlDraft("");
                          setSavedApiBaseUrl("");
                        }}
                        className="min-h-[40px] px-4 py-2 rounded-full text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                      >
                        {t.serverUrlReset}
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}

            {tab === "account" && (
              <>
                <div className="py-4 flex items-center justify-between gap-4">
                  <span className="text-[#71717a] dark:text-[#a1a1aa]">
                    {t.accountNameLabel}
                  </span>
                  <span className="font-medium truncate max-w-[60%] text-right">
                    {userProfile.displayName || userProfile.email.split("@")[0]}
                  </span>
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <span className="text-[#71717a] dark:text-[#a1a1aa]">
                    {t.accountEmailLabel}
                  </span>
                  <span className="font-medium truncate max-w-[65%] text-right">
                    {userProfile.email}
                  </span>
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <span className="text-[#71717a] dark:text-[#a1a1aa]">
                    {t.accountPlanLabel}
                  </span>
                  <span className="font-medium">{t.accountPlanValue}</span>
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <span className="text-[#71717a] dark:text-[#a1a1aa]">
                    {t.signOutLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmSignOutOpen(true)}
                    className="min-h-[38px] px-4 py-1.5 rounded-full text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    {t.signOutLabel}
                  </button>
                </div>

                <div className="py-4 space-y-1.5">
                  <div className="font-semibold">{t.aboutTitle}</div>
                  <p className="text-[12.5px] text-[#71717a] dark:text-[#a1a1aa] leading-relaxed">
                    {t.aboutDesc}
                  </p>
                </div>
              </>
            )}
          </div>
        </main>
      </div>

      <ConfirmDialog
        open={confirmClearOpen}
        title={t.clearAllTitle}
        description={t.clearAllDesc}
        confirmLabel={t.confirmDelete}
        cancelLabel={t.cancel}
        destructive
        onConfirm={() => {
          setConfirmClearOpen(false);
          onClearAllChats();
          onBack();
        }}
        onCancel={() => setConfirmClearOpen(false)}
      />

      <ConfirmDialog
        open={confirmSignOutOpen}
        title={t.signOutTitle}
        description={t.signOutDesc}
        confirmLabel={t.signOutLabel}
        cancelLabel={t.cancel}
        destructive={false}
        onConfirm={() => {
          setConfirmSignOutOpen(false);
          onSignOut();
        }}
        onCancel={() => setConfirmSignOutOpen(false)}
      />
    </div>
  );
};
