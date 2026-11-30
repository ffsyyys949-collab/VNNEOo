import type { GeneratedFile } from "../types/chat";

const EXT_MIME_MAP: Record<string, { mime: string; lang: string }> = {
  js: { mime: "application/javascript;charset=utf-8", lang: "javascript" },
  mjs: { mime: "application/javascript;charset=utf-8", lang: "javascript" },
  cjs: { mime: "application/javascript;charset=utf-8", lang: "javascript" },
  ts: { mime: "text/typescript;charset=utf-8", lang: "typescript" },
  tsx: { mime: "text/typescript;charset=utf-8", lang: "tsx" },
  jsx: { mime: "text/javascript;charset=utf-8", lang: "jsx" },
  lua: { mime: "text/plain;charset=utf-8", lang: "lua" },
  luau: { mime: "text/plain;charset=utf-8", lang: "lua" },
  py: { mime: "text/x-python;charset=utf-8", lang: "python" },
  java: { mime: "text/x-java-source;charset=utf-8", lang: "java" },
  kt: { mime: "text/x-kotlin;charset=utf-8", lang: "kotlin" },
  kts: { mime: "text/x-kotlin;charset=utf-8", lang: "kotlin" },
  cs: { mime: "text/plain;charset=utf-8", lang: "csharp" },
  cpp: { mime: "text/x-c++src;charset=utf-8", lang: "cpp" },
  c: { mime: "text/x-csrc;charset=utf-8", lang: "c" },
  h: { mime: "text/x-chdr;charset=utf-8", lang: "c" },
  php: { mime: "application/x-httpd-php;charset=utf-8", lang: "php" },
  html: { mime: "text/html;charset=utf-8", lang: "html" },
  htm: { mime: "text/html;charset=utf-8", lang: "html" },
  css: { mime: "text/css;charset=utf-8", lang: "css" },
  json: { mime: "application/json;charset=utf-8", lang: "json" },
  xml: { mime: "application/xml;charset=utf-8", lang: "xml" },
  svg: { mime: "image/svg+xml;charset=utf-8", lang: "svg" },
  sql: { mime: "application/sql;charset=utf-8", lang: "sql" },
  sh: { mime: "application/x-sh;charset=utf-8", lang: "bash" },
  bash: { mime: "application/x-sh;charset=utf-8", lang: "bash" },
  yml: { mime: "text/yaml;charset=utf-8", lang: "yaml" },
  yaml: { mime: "text/yaml;charset=utf-8", lang: "yaml" },
  md: { mime: "text/markdown;charset=utf-8", lang: "markdown" },
  txt: { mime: "text/plain;charset=utf-8", lang: "text" },
  properties: { mime: "text/plain;charset=utf-8", lang: "properties" },
  gradle: { mime: "text/plain;charset=utf-8", lang: "groovy" },
  proguard: { mime: "text/plain;charset=utf-8", lang: "text" },
  pro: { mime: "text/plain;charset=utf-8", lang: "text" },
};

export function inferFileMeta(filename: string): { mime: string; lang: string } {
  const clean = filename.trim().split("/").pop() || filename.trim();
  const ext = clean.includes(".") ? clean.split(".").pop()!.toLowerCase() : "";
  return (
    EXT_MIME_MAP[ext] || {
      mime: "text/plain;charset=utf-8",
      lang: ext || "text",
    }
  );
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface ApkBuildRequest {
  appName: string;
  packageName: string;
}

export interface ParsedFileResult {
  displayContent: string;
  files: GeneratedFile[];
  pendingFilename?: string;
  apkBuildRequest?: ApkBuildRequest;
}

const COMPLETE_FILE_RE =
  /<<<VNNEO_FILE\s+(?:name|path)=["']([^"']+)["']\s*>>>\r?\n?([\s\S]*?)<<<VNNEO_END_FILE>>>/g;
const APK_BUILD_RE = /<<<VNNEO_BUILD_APK\b([^>]*)>>>/g;

export function extractGeneratedFiles(
  rawText: string,
  isStreaming = false
): ParsedFileResult {
  if (!rawText) {
    return { displayContent: "", files: [] };
  }

  const files: GeneratedFile[] = [];
  let idx = 0;

  let cleaned = rawText.replace(
    COMPLETE_FILE_RE,
    (_full, rawName: string, rawBody: string) => {
      const filename = String(rawName || `file-${idx + 1}.txt`)
        .trim()
        .replace(/^\/+/, "")
        .slice(0, 180);
      const content = String(rawBody || "").replace(/\n$/, "");
      const meta = inferFileMeta(filename);
      const byteSize = new TextEncoder().encode(content).length;
      files.push({
        id: `vf-${idx}-${filename}`,
        filename,
        language: meta.lang,
        mimeType: meta.mime,
        content,
        size: byteSize,
      });
      idx++;
      return "";
    }
  );

  let apkBuildRequest: ApkBuildRequest | undefined;
  cleaned = cleaned.replace(APK_BUILD_RE, (_full, attrs: string) => {
    const appMatch = /appName=["']([^"']+)["']/i.exec(attrs || "");
    const pkgMatch = /packageName=["']([^"']+)["']/i.exec(attrs || "");
    apkBuildRequest = {
      appName: (appMatch?.[1] || "VN NEO App").trim(),
      packageName: (pkgMatch?.[1] || "com.vnneo.app").trim(),
    };
    return "";
  });

  let pendingFilename: string | undefined;
  if (isStreaming) {
    const partialMatch =
      /<<<VNNEO_FILE\s+(?:name|path)=["']([^"']+)["']\s*>>>[\s\S]*$/.exec(
        cleaned
      );
    if (partialMatch) {
      pendingFilename = partialMatch[1].trim();
      cleaned = cleaned.slice(0, partialMatch.index);
    } else {
      const openingMatch = /<<<VNNEO_(?:FILE|BUILD_APK)[\s\S]*$/.exec(cleaned);
      if (openingMatch) {
        cleaned = cleaned.slice(0, openingMatch.index);
      }
    }
  }

  const displayContent = cleaned.replace(/\n{3,}/g, "\n\n").trim();

  return {
    displayContent,
    files,
    pendingFilename,
    apkBuildRequest,
  };
}

