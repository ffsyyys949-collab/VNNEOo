import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  Search,
  MoreHorizontal,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  Download,
  Settings,
  Check,
  X,
  LogOut,
  User,
  Globe,
  Sun,
  Moon,
  ChevronUp,
} from "lucide-react";
import type {
  AppSettings,
  Conversation,
  LanguageMode,
  UserProfileInfo,
} from "../types/chat";
import { getT } from "../utils/i18n";
import {
  VNNeoEmblem,
  NewChatIcon,
  SidebarIcon,
  TempChatIcon,
} from "./ChatLogo";
import { ConfirmDialog } from "./ui";

interface SidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  onToggleDesktop: () => void;
  conversations: Conversation[];
  activeId: string | null;
  isTemporaryMode: boolean;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onToggleTemporary: () => void;
  onOpenSearch: () => void;
  onOpenSettings: (initialTab?: "general" | "account" | "models") => void;
  onRenameConversation: (id: string, title: string) => void;
  onDeleteConversation: (id: string) => void;
  onTogglePin: (id: string) => void;
  onExportConversation: (conv: Conversation) => void;
  settings: AppSettings;
  resolvedDark: boolean;
  onUpdateSettings: (next: AppSettings) => void;
  onSignOut: () => void;
  userProfile: UserProfileInfo;
}

type GroupKey =
  | "pinned"
  | "today"
  | "yesterday"
  | "last7Days"
  | "last30Days"
  | "older";

function groupConversations(
  convs: Conversation[]
): Record<GroupKey, Conversation[]> {
  const groups: Record<GroupKey, Conversation[]> = {
    pinned: [],
    today: [],
    yesterday: [],
    last7Days: [],
    last30Days: [],
    older: [],
  };

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const oneDay = 86400000;

  const sorted = [...convs].sort((a, b) => b.updatedAt - a.updatedAt);

  for (const c of sorted) {
    if (c.pinned) {
      groups.pinned.push(c);
      continue;
    }
    const diff = startOfToday - c.updatedAt;
    if (c.updatedAt >= startOfToday) {
      groups.today.push(c);
    } else if (diff < oneDay) {
      groups.yesterday.push(c);
    } else if (diff < 7 * oneDay) {
      groups.last7Days.push(c);
    } else if (diff < 30 * oneDay) {
      groups.last30Days.push(c);
    } else {
      groups.older.push(c);
    }
  }

  return groups;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  onCloseMobile,
  onToggleDesktop,
  conversations,
  activeId,
  isTemporaryMode,
  onSelectConversation,
  onNewChat,
  onToggleTemporary,
  onOpenSearch,
  onOpenSettings,
  onRenameConversation,
  onDeleteConversation,
  onTogglePin,
  onExportConversation,
  settings,
  resolvedDark,
  onUpdateSettings,
  onSignOut,
  userProfile,
}) => {
  const t = getT(settings.language);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [historyFilter, setHistoryFilter] = useState("");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);

  const editInputRef = useRef<HTMLInputElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editingId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      setMenuOpenId(null);
      if (
        profileRef.current &&
        !profileRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    if (menuOpenId || profileMenuOpen) {
      window.addEventListener("click", handleClickOutside);
      return () => window.removeEventListener("click", handleClickOutside);
    }
  }, [menuOpenId, profileMenuOpen]);

  const filteredConversations = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, historyFilter]);

  const groups = groupConversations(filteredConversations);
  const groupOrder: Array<{ key: GroupKey; label: string }> = [
    { key: "pinned", label: t.pinned },
    { key: "today", label: t.today },
    { key: "yesterday", label: t.yesterday },
    { key: "last7Days", label: t.last7Days },
    { key: "last30Days", label: t.last30Days },
    { key: "older", label: t.older },
  ];

  const submitRename = (id: string) => {
    const trimmed = editValue.trim();
    if (trimmed) {
      onRenameConversation(id, trimmed);
    }
    setEditingId(null);
  };

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/55 md:hidden transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed md:static inset-y-0 left-0 z-40 flex flex-col bg-[#f3f3f5] dark:bg-[#121215] border-r border-black/[0.08] dark:border-white/[0.08] transition-all duration-200 ease-out overflow-hidden shrink-0 ${
          isOpen
            ? "w-[272px] max-w-[84vw] translate-x-0"
            : "w-0 -translate-x-full md:translate-x-0 md:w-0 md:border-r-0"
        }`}
        aria-label="Sidebar"
      >
        <div className="w-[272px] max-w-[84vw] h-full flex flex-col">
          {/* Top Bar */}
          <div className="safe-top h-14 px-2.5 flex items-center justify-between shrink-0 border-b border-black/[0.06] dark:border-white/[0.06]">
            <button
              type="button"
              onClick={() => {
                onToggleDesktop();
                onCloseMobile();
              }}
              className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
              title="Toggle sidebar"
              aria-label="Toggle sidebar"
            >
              <SidebarIcon className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  onOpenSearch();
                  onCloseMobile();
                }}
                className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
                title={`${t.searchChats} (Ctrl+K)`}
                aria-label={t.searchChats}
              >
                <Search className="w-[18px] h-[18px]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  onNewChat();
                  onCloseMobile();
                }}
                className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
                title={t.newChat}
                aria-label={t.newChat}
              >
                <NewChatIcon className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Primary Navigation */}
          <div className="px-2.5 pt-2.5 pb-1.5 space-y-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onCloseMobile();
              }}
              className="w-full min-h-[42px] flex items-center gap-3 px-3 py-2 rounded-full text-[13.5px] font-medium text-[#09090b] dark:text-[#f4f4f5] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <span className="w-6 h-6 rounded-full border border-black/10 dark:border-white/12 bg-white dark:bg-[#18181b] flex items-center justify-center shrink-0">
                <VNNeoEmblem className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">{t.newChat}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenSearch();
                onCloseMobile();
              }}
              className="w-full min-h-[42px] flex items-center gap-3 px-3 py-2 rounded-full text-[13.5px] text-[#3f3f46] dark:text-[#d4d4d8] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <span className="w-6 h-6 flex items-center justify-center shrink-0 text-[#71717a] dark:text-[#a1a1aa]">
                <Search className="w-4 h-4" />
              </span>
              <span className="truncate">{t.searchChats}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onToggleTemporary();
                onCloseMobile();
              }}
              className={`w-full min-h-[42px] flex items-center gap-3 px-3 py-2 rounded-full text-[13.5px] transition-colors cursor-pointer ${
                isTemporaryMode
                  ? "bg-black/[0.07] dark:bg-white/[0.09] font-medium text-[#09090b] dark:text-white"
                  : "text-[#3f3f46] dark:text-[#d4d4d8] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
              }`}
            >
              <span className="w-6 h-6 flex items-center justify-center shrink-0 text-[#71717a] dark:text-[#a1a1aa]">
                <TempChatIcon active={isTemporaryMode} className="w-4 h-4" />
              </span>
              <span className="truncate">{t.tempChat}</span>
            </button>
          </div>

          {/* Inline quick history filter */}
          {conversations.length > 4 && (
            <div className="px-2.5 pb-1.5 shrink-0">
              <div className="flex items-center gap-2 h-9 px-3.5 rounded-full bg-white/80 dark:bg-[#18181b] border border-black/[0.07] dark:border-white/[0.07]">
                <Search className="w-3.5 h-3.5 text-[#71717a] shrink-0" />
                <input
                  type="text"
                  value={historyFilter}
                  onChange={(e) => setHistoryFilter(e.target.value)}
                  placeholder={t.filterHistoryPlaceholder}
                  className="flex-1 min-w-0 bg-transparent text-[12.5px] text-[#09090b] dark:text-[#f4f4f5] placeholder:text-[#71717a] focus:outline-none"
                />
                {historyFilter && (
                  <button
                    type="button"
                    onClick={() => setHistoryFilter("")}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#71717a] hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer shrink-0"
                    aria-label="Clear filter"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Conversation History */}
          <div className="flex-1 overflow-y-auto px-2 py-2 space-y-4">
            {filteredConversations.length === 0 ? (
              <div className="px-3 py-6 text-[12.5px] text-[#71717a]">
                {historyFilter ? t.noResults : t.noHistory}
              </div>
            ) : (
              groupOrder.map(({ key, label }) => {
                const items = groups[key];
                if (items.length === 0) return null;

                return (
                  <div key={key}>
                    <div className="px-2.5 pb-1 text-[11.5px] font-medium text-[#71717a]">
                      {label}
                    </div>
                    <div className="space-y-0.5">
                      {items.map((conv) => {
                        const isActive =
                          !isTemporaryMode && activeId === conv.id;
                        const isEditing = editingId === conv.id;

                        return (
                          <div
                            key={conv.id}
                            className={`group relative flex items-center rounded-full transition-colors ${
                              isActive
                                ? "bg-black/[0.07] dark:bg-[#222227]"
                                : "hover:bg-black/[0.04] dark:hover:bg-[#1a1a1f]"
                            }`}
                          >
                            {isEditing ? (
                              <div className="flex items-center w-full gap-1 px-2 py-1">
                                <input
                                  ref={editInputRef}
                                  type="text"
                                  value={editValue}
                                  onChange={(e) => setEditValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      submitRename(conv.id);
                                    } else if (e.key === "Escape") {
                                      setEditingId(null);
                                    }
                                  }}
                                  className="flex-1 min-w-0 bg-white dark:bg-[#18181b] text-[13px] text-[#09090b] dark:text-white px-3 py-1.5 rounded-full border border-black/15 dark:border-white/20 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => submitRename(conv.id)}
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#09090b] dark:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer shrink-0"
                                  aria-label="Save"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#71717a] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer shrink-0"
                                  aria-label="Cancel"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectConversation(conv.id);
                                    onCloseMobile();
                                  }}
                                  className="flex-1 min-w-0 min-h-[40px] text-left pl-3.5 pr-1 py-2 text-[13.5px] text-[#09090b] dark:text-[#e4e4e7] truncate cursor-pointer"
                                  title={conv.title}
                                >
                                  {conv.title}
                                </button>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setProfileMenuOpen(false);
                                    setMenuOpenId(
                                      menuOpenId === conv.id ? null : conv.id
                                    );
                                  }}
                                  className={`mr-1 w-8 h-8 flex items-center justify-center rounded-full text-[#71717a] dark:text-[#a1a1aa] hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-opacity cursor-pointer shrink-0 ${
                                    menuOpenId === conv.id || isActive
                                      ? "opacity-100"
                                      : "opacity-70 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                                  }`}
                                  aria-label={t.chatOptionsLabel}
                                  title={t.chatOptionsLabel}
                                >
                                  <MoreHorizontal className="w-4 h-4" />
                                </button>
                              </>
                            )}

                            {menuOpenId === conv.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="vn-menu-enter absolute right-1 top-full mt-1.5 z-50 w-48 rounded-[28px] bg-white dark:bg-[#1b1b20] border border-black/[0.12] dark:border-white/[0.12] shadow-md p-1.5 text-[13px] text-[#09090b] dark:text-[#f4f4f5]"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    onTogglePin(conv.id);
                                    setMenuOpenId(null);
                                  }}
                                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                                >
                                  {conv.pinned ? (
                                    <>
                                      <PinOff className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                                      <span>{t.unpin}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Pin className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                                      <span>{t.pin}</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(conv.id);
                                    setEditValue(conv.title);
                                    setMenuOpenId(null);
                                  }}
                                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                                  <span>{t.rename}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onExportConversation(conv);
                                    setMenuOpenId(null);
                                  }}
                                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                                >
                                  <Download className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                                  <span>{t.exportMd}</span>
                                </button>
                                <div className="my-1 mx-2 border-t border-black/[0.07] dark:border-white/[0.07]" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    setDeleteTargetId(conv.id);
                                  }}
                                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-full text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                  <span>{t.delete}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Profile Trigger & Anchored Profile Menu */}
          <div
            ref={profileRef}
            className="safe-bottom relative p-2 border-t border-black/[0.07] dark:border-white/[0.07] shrink-0"
          >
            {profileMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="vn-menu-enter absolute left-2 right-2 bottom-full mb-2 z-50 rounded-[28px] bg-white dark:bg-[#1b1b20] border border-black/[0.12] dark:border-white/[0.12] shadow-md p-1.5 text-[13px] text-[#09090b] dark:text-[#f4f4f5]"
              >
                <div className="px-3.5 py-2 mb-1 border-b border-black/[0.07] dark:border-white/[0.07]">
                  <div className="text-[12px] font-medium truncate">
                    {userProfile.displayName || userProfile.email.split("@")[0]}
                  </div>
                  <div className="text-[11px] text-[#71717a] truncate">
                    {userProfile.email}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({
                      ...settings,
                      language:
                        settings.language === "id"
                          ? ("en" as LanguageMode)
                          : ("id" as LanguageMode),
                    });
                  }}
                  className="w-full min-h-[38px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Globe className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                    <span>{t.language}</span>
                  </span>
                  <span className="text-[12px] font-medium text-[#71717a] dark:text-[#a1a1aa]">
                    {settings.language === "id" ? "ID" : "EN"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({
                      ...settings,
                      theme: resolvedDark ? "light" : "dark",
                    });
                  }}
                  className="w-full min-h-[38px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    {resolvedDark ? (
                      <Sun className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                    ) : (
                      <Moon className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                    )}
                    <span>{t.theme}</span>
                  </span>
                  <span className="text-[12px] font-medium text-[#71717a] dark:text-[#a1a1aa]">
                    {resolvedDark ? t.themeDark : t.themeLight}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenSettings("account");
                    onCloseMobile();
                  }}
                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                >
                  <User className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                  <span>{t.account}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenSettings("general");
                    onCloseMobile();
                  }}
                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                >
                  <Settings className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa]" />
                  <span>{t.settings}</span>
                </button>

                <div className="my-1 mx-2 border-t border-black/[0.07] dark:border-white/[0.07]" />

                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setSignOutConfirmOpen(true);
                  }}
                  className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 rounded-full text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>{t.signOutLabel}</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpenId(null);
                setProfileMenuOpen((prev) => !prev);
              }}
              aria-expanded={profileMenuOpen}
              aria-label={t.profileMenuLabel}
              className="w-full min-h-[48px] flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              title={userProfile.email}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {userProfile.photoURL ? (
                  <img
                    src={userProfile.photoURL}
                    alt={userProfile.displayName || userProfile.email}
                    className="w-8 h-8 rounded-full object-cover shrink-0 border border-black/10 dark:border-white/10"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-[#e4e4e7] dark:bg-[#27272c] text-[#09090b] dark:text-[#f4f4f5] text-xs font-semibold flex items-center justify-center shrink-0 border border-black/10 dark:border-white/10 uppercase">
                    {(userProfile.displayName || userProfile.email || "U")
                      .trim()
                      .slice(0, 2)}
                  </div>
                )}
                <div className="min-w-0 text-left">
                  <div className="text-[13.5px] font-medium text-[#09090b] dark:text-[#f4f4f5] truncate">
                    {userProfile.displayName || userProfile.email.split("@")[0]}
                  </div>
                  <div className="text-[11px] text-[#71717a] truncate">
                    {userProfile.email}
                  </div>
                </div>
              </div>
              <ChevronUp
                className={`w-4 h-4 text-[#71717a] shrink-0 transition-transform duration-150 ${
                  profileMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          </div>
        </div>
      </aside>

      <ConfirmDialog
        open={Boolean(deleteTargetId)}
        title={t.deleteChatTitle}
        description={t.deleteChatDesc}
        confirmLabel={t.delete}
        cancelLabel={t.cancel}
        destructive
        onConfirm={() => {
          if (deleteTargetId) onDeleteConversation(deleteTargetId);
          setDeleteTargetId(null);
        }}
        onCancel={() => setDeleteTargetId(null)}
      />

      <ConfirmDialog
        open={signOutConfirmOpen}
        title={t.signOutTitle}
        description={t.signOutDesc}
        confirmLabel={t.signOutLabel}
        cancelLabel={t.cancel}
        destructive={false}
        onConfirm={() => {
          setSignOutConfirmOpen(false);
          onSignOut();
        }}
        onCancel={() => setSignOutConfirmOpen(false)}
      />
    </>
  );
};
