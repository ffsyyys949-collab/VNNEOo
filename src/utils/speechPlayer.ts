import type { LanguageMode, VoicePreset } from "../types/chat";
import { getAuthHeaders } from "../lib/firebase";
import { apiUrl, parseJsonResponseSafely } from "../lib/api";

export interface ActiveSpeechHandle {
  stop: () => void;
}

let serverTtsCooldownUntil = 0;

export function cleanTextForSpeechClient(text: string): string {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " kode program ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[.*?\]\(.*?\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
}

function pickBestBrowserVoice(
  voices: SpeechSynthesisVoice[],
  language: LanguageMode
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const langPrefix = language === "en" ? "en" : "id";
  const matching = voices.filter((v) =>
    v.lang.toLowerCase().startsWith(langPrefix)
  );
  const pool = matching.length > 0 ? matching : voices;
  const femalePreferred = pool.find((v) =>
    /gadis|female|woman|putri|sinta|damayanti|zira|aria|jenny|samantha|google bahasa indonesia/i.test(
      v.name
    )
  );
  return femalePreferred || pool[0] || null;
}

export function playBrowserSpeechFallback(params: {
  text: string;
  language: LanguageMode;
  voicePreset: VoicePreset;
  onStart?: () => void;
  onEnd?: () => void;
}): ActiveSpeechHandle | null {
  if (
    typeof window === "undefined" ||
    typeof window.speechSynthesis === "undefined" ||
    typeof SpeechSynthesisUtterance === "undefined"
  ) {
    return null;
  }

  const cleaned = cleanTextForSpeechClient(params.text);
  if (!cleaned) return null;

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.lang = params.language === "en" ? "en-US" : "id-ID";

    const voices = window.speechSynthesis.getVoices();
    const chosen = pickBestBrowserVoice(voices, params.language);
    if (chosen) {
      utterance.voice = chosen;
    }

    if (params.voicePreset === "nadia_chill") {
      utterance.pitch = 0.98;
      utterance.rate = 0.96;
    } else if (params.voicePreset === "bintang_bright") {
      utterance.pitch = 1.12;
      utterance.rate = 1.07;
    } else {
      utterance.pitch = 1.06;
      utterance.rate = 1.02;
    }

    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      params.onEnd?.();
    };

    utterance.onstart = () => params.onStart?.();
    utterance.onend = finish;
    utterance.onerror = finish;

    params.onStart?.();
    window.speechSynthesis.speak(utterance);

    return {
      stop: () => {
        ended = true;
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore speechSynthesis cancel error
        }
      },
    };
  } catch {
    return null;
  }
}

export async function playVoiceWithFallback(params: {
  text: string;
  language: LanguageMode;
  voicePreset: VoicePreset;
  onStart?: () => void;
  onEnd?: () => void;
}): Promise<ActiveSpeechHandle> {
  const cleaned = cleanTextForSpeechClient(params.text);
  if (!cleaned) {
    throw new Error("Teks suara kosong.");
  }

  if (Date.now() >= serverTtsCooldownUntil) {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(apiUrl("/api/tts"), {
        method: "POST",
        headers,
        body: JSON.stringify({
          text: cleaned,
          voicePreset: params.voicePreset,
        }),
      });

      if (res.status === 429) {
        serverTtsCooldownUntil = Date.now() + 10 * 60 * 1000;
      } else if (res.ok) {
        const data = await parseJsonResponseSafely<{ audioDataUrl?: string }>(
          res,
          "TTS"
        );
        if (data.audioDataUrl) {
          const audio = new Audio(data.audioDataUrl);
          let stopped = false;
          const finish = () => {
            if (stopped) return;
            stopped = true;
            params.onEnd?.();
          };
          audio.onended = finish;
          audio.onerror = finish;
          params.onStart?.();
          await audio.play();
          return {
            stop: () => {
              stopped = true;
              audio.pause();
              audio.currentTime = 0;
            },
          };
        }
      }
    } catch {
      // Fall through silently to browser Web Speech fallback
    }
  }

  const fallbackHandle = playBrowserSpeechFallback(params);
  if (fallbackHandle) {
    return fallbackHandle;
  }

  throw new Error(
    "Layanan suara server mencapai batas kuota dan perangkat tidak mendukung pemutaran suara."
  );
}
