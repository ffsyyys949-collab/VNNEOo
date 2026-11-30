import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

interface ToggleSwitchProps {
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
}

export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  onChange,
  ariaLabel,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={onChange}
    className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors duration-150 p-0.5 cursor-pointer shrink-0 border ${
      checked
        ? "bg-[#09090b] border-[#09090b] dark:bg-[#f4f4f5] dark:border-[#f4f4f5]"
        : "bg-[#e4e4e7] border-black/10 dark:bg-[#27272a] dark:border-white/12"
    }`}
  >
    <span
      className={`block w-4.5 h-4.5 rounded-full transition-transform duration-150 ${
        checked
          ? "translate-x-5 bg-white dark:bg-[#0b0b0d]"
          : "translate-x-0 bg-white dark:bg-[#a1a1aa]"
      }`}
    />
  </button>
);

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (val: T) => void;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex items-center p-1 rounded-full bg-[#e4e4e7]/85 dark:bg-[#141417] border border-black/[0.08] dark:border-white/[0.09] shrink-0"
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`min-h-[34px] px-3.5 py-1 rounded-full text-[13px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? "bg-white text-[#09090b] dark:bg-[#27272c] dark:text-[#f4f4f5] border border-black/[0.08] dark:border-white/[0.1]"
                : "text-[#52525b] dark:text-[#a1a1aa] hover:text-[#09090b] dark:hover:text-[#f4f4f5] border border-transparent"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
}

interface AnchoredSelectProps<T extends string> {
  value: T;
  options: Array<SelectOption<T>>;
  onChange: (val: T) => void;
  ariaLabel?: string;
  align?: "left" | "right";
  direction?: "down" | "up";
  compact?: boolean;
}

export function AnchoredSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  align = "right",
  direction = "down",
  compact = false,
}: AnchoredSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const current = options.find((o) => o.value === value) || options[0];

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-between gap-2 rounded-full border border-black/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#18181b] hover:bg-[#f4f4f5] dark:hover:bg-[#222227] text-[#09090b] dark:text-[#f4f4f5] transition-colors duration-150 cursor-pointer whitespace-nowrap ${
          compact ? "min-h-[36px] px-3.5 text-[12.5px]" : "min-h-[40px] px-4 text-[13.5px]"
        }`}
      >
        <span className="truncate font-medium">{current?.label}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#71717a] dark:text-[#a1a1aa] shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={`vn-menu-enter absolute z-50 min-w-[180px] max-w-[min(280px,calc(100vw-32px))] rounded-[28px] bg-white dark:bg-[#18181b] border border-black/[0.12] dark:border-white/[0.12] p-1.5 shadow-md ${
            align === "right" ? "right-0" : "left-0"
          } ${direction === "up" ? "bottom-full mb-2" : "top-full mt-2"}`}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2 rounded-full text-left transition-colors cursor-pointer ${
                  selected
                    ? "bg-black/[0.06] dark:bg-white/[0.1] text-[#09090b] dark:text-white"
                    : "text-[#3f3f46] dark:text-[#d4d4d8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-medium truncate">
                    {opt.label}
                  </div>
                  {opt.description && (
                    <div className="text-[11.5px] text-[#71717a] dark:text-[#a1a1aa] leading-snug mt-0.5">
                      {opt.description}
                    </div>
                  )}
                </div>
                {selected && (
                  <Check className="w-3.5 h-3.5 text-[#09090b] dark:text-[#f4f4f5] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = true,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/55"
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="vn-menu-enter w-full max-w-[352px] rounded-[32px] bg-white dark:bg-[#18181b] border border-black/[0.12] dark:border-white/[0.12] p-5 sm:p-6 shadow-lg"
      >
        <h3 className="text-[15.5px] font-semibold text-[#09090b] dark:text-[#f4f4f5]">
          {title}
        </h3>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[#52525b] dark:text-[#a1a1aa]">
          {description}
        </p>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] px-4 py-1.5 rounded-full text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.12] text-[#09090b] dark:text-[#e4e4e7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[40px] px-4 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
              destructive
                ? "bg-red-600 text-white hover:bg-red-700"
                : "bg-[#09090b] text-white dark:bg-[#f4f4f5] dark:text-[#0b0b0d] hover:opacity-90"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
