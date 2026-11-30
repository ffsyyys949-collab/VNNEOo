import React from "react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Terjadi kesalahan pada aplikasi.",
    };
  }

  componentDidCatch(error: Error) {
    console.error("App ErrorBoundary:", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh w-screen bg-[#fafafa] dark:bg-[#0b0b0d] text-[#09090b] dark:text-[#f4f4f5] flex items-center justify-center p-6">
          <div className="max-w-sm w-full rounded-[32px] bg-white dark:bg-[#141417] border border-black/[0.1] dark:border-white/[0.1] p-6 text-center space-y-4">
            <h1 className="text-base font-semibold">VN NEO</h1>
            <p className="text-[13.5px] text-[#52525b] dark:text-[#a1a1aa] break-words">
              Terjadi kendala sementara saat memuat sesi Anda. Silakan muat ulang halaman.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[42px] px-6 py-2 rounded-full text-[13.5px] font-medium bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] hover:opacity-90 cursor-pointer"
            >
              Muat Ulang
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
