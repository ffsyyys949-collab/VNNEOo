import React from "react";

export const USER_BRAND_LOGO_PATH =
  "/assets/aistudio/file_000000002b94821183ba8c45f2166d46_52b8d5a7.png";

export function VNNeoEmblem({
  className = "w-5 h-5",
}: {
  className?: string;
}) {
  return (
    <img
      src={USER_BRAND_LOGO_PATH}
      alt="VN NEO"
      draggable={false}
      referrerPolicy="no-referrer"
      className={`${className} object-contain select-none mix-blend-multiply dark:invert dark:mix-blend-screen`}
    />
  );
}

export function SidebarIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9 4v16" />
    </svg>
  );
}

export function NewChatIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3H6a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-6" />
      <path d="M18.375 2.625a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.375-9.375z" />
    </svg>
  );
}

export function TempChatIcon({
  active = false,
  className = "w-5 h-5",
}: {
  active?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={active ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={active ? undefined : "2.5 2.5"}
      className={className}
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-3.5-7.12" />
      <path d="M14.5 2.34A9 9 0 0 1 21 12c0 4.97-4.03 9-9 9l-5 1 1.3-3.9" />
    </svg>
  );
}
