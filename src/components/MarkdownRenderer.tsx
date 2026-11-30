import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, Play } from "lucide-react";
import { copyTextSafely } from "../utils/nativeBridge";

interface MarkdownRendererProps {
  content: string;
  copyLabel: string;
  copiedLabel: string;
  previewLabel: string;
  onPreviewHtml?: (code: string, lang: string) => void;
}

function extractTextContent(node: React.ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractTextContent).join("");
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode };
    return extractTextContent(props.children);
  }
  return "";
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  copyLabel,
  copiedLabel,
  previewLabel,
  onPreviewHtml,
}) => {
  return (
    <div className="text-[15px] leading-[1.7] text-[#09090b] dark:text-[#f4f4f5] break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          h1: ({ children }) => (
            <h1 className="text-2xl font-semibold mt-6 mb-3 tracking-tight text-[#0d0d0d] dark:text-white first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-xl font-semibold mt-6 mb-2.5 tracking-tight text-[#0d0d0d] dark:text-white first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-[17px] font-semibold mt-5 mb-2 text-[#0d0d0d] dark:text-white first:mt-0">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="text-[15.5px] font-semibold mt-4 mb-1.5 text-[#0d0d0d] dark:text-white first:mt-0">
              {children}
            </h4>
          ),
          p: ({ children }) => (
            <p className="mb-3.5 last:mb-0 leading-[1.7]">{children}</p>
          ),
          ul: ({ children }) => (
            <ul className="mb-4 pl-6 list-disc space-y-1.5 marker:text-[#5d5d5d] dark:marker:text-[#9b9b9b]">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-4 pl-6 list-decimal space-y-1.5 marker:text-[#5d5d5d] dark:marker:text-[#9b9b9b] marker:font-medium">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-[1.68]">{children}</li>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#0969da] dark:text-[#6cb6ff] underline decoration-1 underline-offset-2 hover:opacity-80 transition-opacity"
            >
              {children}
            </a>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-4 rounded-[28px] bg-[#f4f4f5] dark:bg-[#141417] border border-black/[0.08] dark:border-white/[0.08] px-5 py-3.5 text-[#3f3f46] dark:text-[#d4d4d8]">
              {children}
            </blockquote>
          ),
          hr: () => (
            <hr className="my-6 border-t border-black/[0.08] dark:border-white/[0.08]" />
          ),
          table: ({ children }) => (
            <div className="my-4 w-full overflow-x-auto rounded-[28px] border border-black/[0.09] dark:border-white/[0.09]">
              <table className="w-full text-left text-sm border-collapse">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-[#f4f4f5] dark:bg-[#18181b] text-[#09090b] dark:text-[#f4f4f5]">
              {children}
            </thead>
          ),
          th: ({ children }) => (
            <th className="px-4 py-2.5 font-semibold border-b border-black/10 dark:border-white/10 whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-4 py-2.5 border-b border-black/5 dark:border-white/5 align-top tabular-nums">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children, ...props }) => {
            const match = /language-([\w-]+)/.exec(className || "");
            const isBlock = Boolean(match) || String(children).includes("\n");

            if (!isBlock) {
              return (
                <code
                  className="px-2 py-0.5 mx-0.5 rounded-full bg-[#e4e4e7]/70 dark:bg-[#202024] text-[#09090b] dark:text-[#f4f4f5] text-[13.5px] font-mono"
                  {...props}
                >
                  {children}
                </code>
              );
            }

            const lang = match ? match[1] : "text";
            const rawCode = extractTextContent(children).replace(/\n$/, "");

            return (
              <CodeBlock
                lang={lang}
                rawCode={rawCode}
                className={className}
                copyLabel={copyLabel}
                copiedLabel={copiedLabel}
                previewLabel={previewLabel}
                onPreviewHtml={onPreviewHtml}
              >
                {children}
              </CodeBlock>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

interface CodeBlockProps {
  lang: string;
  rawCode: string;
  className?: string;
  copyLabel: string;
  copiedLabel: string;
  previewLabel: string;
  onPreviewHtml?: (code: string, lang: string) => void;
  children: React.ReactNode;
}

const CodeBlock: React.FC<CodeBlockProps> = ({
  lang,
  rawCode,
  className,
  copyLabel,
  copiedLabel,
  previewLabel,
  onPreviewHtml,
  children,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyTextSafely(rawCode);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const canPreview =
    Boolean(onPreviewHtml) &&
    (lang.toLowerCase() === "html" || lang.toLowerCase() === "svg");

  return (
    <div className="my-4 rounded-[28px] overflow-hidden bg-[#121215] border border-black/[0.1] dark:border-white/[0.1]">
      <div className="flex items-center justify-between px-4 py-2.5 bg-[#1a1a1f] border-b border-white/[0.07] text-[#a1a1aa] text-xs select-none">
        <span className="font-mono lowercase">{lang}</span>
        <div className="flex items-center gap-2">
          {canPreview && onPreviewHtml && (
            <button
              type="button"
              onClick={() => onPreviewHtml(rawCode, lang)}
              className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] text-[#d4d4d8] hover:text-white hover:bg-white/[0.12] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{previewLabel}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] text-[#d4d4d8] hover:text-white hover:bg-white/[0.12] transition-colors cursor-pointer whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-white" />
                <span>{copiedLabel}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>{copyLabel}</span>
              </>
            )}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto p-4 text-[13.5px] leading-[1.6] font-mono text-[#ececec]">
        <pre className="m-0 bg-transparent p-0">
          <code className={className}>{children}</code>
        </pre>
      </div>
    </div>
  );
};
