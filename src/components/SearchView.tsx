import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, MessageSquare, Search, X } from "lucide-react";
import type { Conversation, LanguageMode } from "../types/chat";
import { getT } from "../utils/i18n";

interface SearchViewProps {
  conversations: Conversation[];
  activeId: string | null;
  language: LanguageMode;
  onSelectConversation: (id: string) => void;
  onBack: () => void;
}

function formatShortDate(ts: number, lang: LanguageMode): string {
  try {
    return new Date(ts).toLocaleDateString(lang === "id" ? "id-ID" : "en-US", {
      day: "numeric",
      month: "short",
    });
  } catch {
    return "";
  }
}

export const SearchView: React.FC<SearchViewProps> = ({
  conversations,
  activeId,
  language,
  onSelectConversation,
  onBack,
}) => {
  const t = getT(language);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted.slice(0, 30);
    return sorted.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [conversations, query]);

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-[#fafafa] dark:bg-[#0b0b0d]">
      {/* Integrated Sticky Search Bar */}
      <header className="safe-top h-14 px-3 sm:px-6 border-b border-black/[0.08] dark:border-white/[0.08] bg-[#fafafa] dark:bg-[#0b0b0d] flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onBack}
          className="w-10 h-10 flex items-center justify-center rounded-full text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#09090b] dark:hover:text-white transition-colors cursor-pointer shrink-0"
          aria-label={t.back}
          title={t.back}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <div className="flex-1 flex items-center gap-2.5 min-w-0 h-10 px-4 rounded-full bg-white dark:bg-[#141417] border border-black/[0.1] dark:border-white/[0.1]">
          <Search className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="flex-1 min-w-0 bg-transparent text-[14px] text-[#09090b] dark:text-[#f4f4f5] placeholder:text-[#71717a] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#71717a] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[#09090b] dark:hover:text-white cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
        <div className="max-w-[760px] mx-auto">
          <div className="px-2 pb-2.5 text-[12px] text-[#71717a] dark:text-[#a1a1aa] flex items-center justify-between">
            <span>{t.searchHint}</span>
            <span className="tabular-nums">{results.length}</span>
          </div>

          {results.length === 0 ? (
            <div className="py-16 text-center text-[13.5px] text-[#71717a] dark:text-[#a1a1aa] rounded-[28px] bg-white dark:bg-[#121215] border border-black/[0.08] dark:border-white/[0.08]">
              {t.noResults}
            </div>
          ) : (
            <div className="rounded-[28px] bg-white dark:bg-[#121215] border border-black/[0.08] dark:border-white/[0.08] p-1.5 space-y-1">
              {results.map((conv) => {
                const lastMsg = conv.messages[conv.messages.length - 1];
                const isSelected = activeId === conv.id;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => {
                      onSelectConversation(conv.id);
                      onBack();
                    }}
                    className={`w-full min-h-[56px] flex items-start gap-3 px-4 py-3 rounded-[22px] text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-black/[0.06] dark:bg-white/[0.08]"
                        : "hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                    }`}
                  >
                    <MessageSquare className="w-4 h-4 text-[#71717a] dark:text-[#a1a1aa] mt-1 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[14px] font-medium text-[#09090b] dark:text-[#f4f4f5] truncate">
                          {conv.title}
                        </span>
                        <span className="text-[11.5px] text-[#71717a] shrink-0 tabular-nums">
                          {formatShortDate(conv.updatedAt, language)}
                        </span>
                      </div>
                      {lastMsg && (
                        <div className="text-[12.5px] text-[#52525b] dark:text-[#a1a1aa] truncate mt-0.5">
                          {lastMsg.content.slice(0, 120)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
