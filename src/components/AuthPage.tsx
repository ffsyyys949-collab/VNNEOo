import React, { useState } from "react";
import type { User } from "firebase/auth";
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  MailCheck,
  Moon,
  RefreshCw,
  Sun,
} from "lucide-react";
import type { LanguageMode } from "../types/chat";
import { auth, googleProvider } from "../lib/firebase";
import { isAndroidWebView } from "../lib/api";
import { VNNeoEmblem } from "./ChatLogo";
import { AnchoredSelect, SegmentedControl } from "./ui";

interface AuthPageProps {
  language: LanguageMode;
  onChangeLanguage: (lang: LanguageMode) => void;
  resolvedDark: boolean;
  onToggleTheme: () => void;
  unverifiedUser: User | null;
  onVerifiedRefresh: () => Promise<void>;
}

const GoogleIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] shrink-0" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M12 5.04c1.64 0 3.12.56 4.28 1.67l3.2-3.2C17.52 1.68 14.96.6 12 .6 7.36.6 3.36 3.26 1.42 7.14l3.73 2.9C6.04 7.36 8.78 5.04 12 5.04z"
    />
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.51h6.45c-.28 1.48-1.12 2.74-2.39 3.59l3.69 2.86c2.16-1.99 3.74-4.93 3.74-8.69z"
    />
    <path
      fill="#FBBC05"
      d="M5.15 14.96A6.96 6.96 0 0 1 4.78 12c0-1.03.18-2.02.37-2.96L1.42 6.14A11.4 11.4 0 0 0 .6 12c0 1.84.44 3.58 1.22 5.14l3.33-2.18z"
    />
    <path
      fill="#34A853"
      d="M12 23.4c3.08 0 5.66-1.02 7.55-2.76l-3.69-2.86c-1.02.69-2.34 1.1-3.86 1.1-3.22 0-5.96-2.32-6.85-5.04l-3.73 2.9C3.36 20.74 7.36 23.4 12 23.4z"
    />
  </svg>
);

export const AuthPage: React.FC<AuthPageProps> = ({
  language,
  onChangeLanguage,
  resolvedDark,
  onToggleTheme,
  unverifiedUser,
  onVerifiedRefresh,
}) => {
  const isId = language === "id";
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  const mapAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code || "";
    if (code === "auth/popup-closed-by-user") {
      return isId
        ? "Jendela login Google ditutup sebelum selesai."
        : "Google sign-in popup was closed before completing.";
    }
    if (code === "auth/operation-not-allowed") {
      return isId
        ? "Login Email/Sandi belum diaktifkan di Firebase Console. Gunakan Lanjutkan dengan Google di atas."
        : "Email/Password sign-in is not enabled yet. Use Continue with Google above.";
    }
    if (
      code === "auth/invalid-credential" ||
      code === "auth/wrong-password" ||
      code === "auth/user-not-found"
    ) {
      return isId ? "Email atau kata sandi salah." : "Invalid email or password.";
    }
    if (code === "auth/email-already-in-use") {
      return isId
        ? "Email ini sudah terdaftar. Silakan pindah ke tab Masuk."
        : "This email is already registered. Please switch to Log in.";
    }
    if (code === "auth/weak-password") {
      return isId
        ? "Kata sandi minimal 6 karakter."
        : "Password must be at least 6 characters.";
    }
    if (code === "auth/invalid-email") {
      return isId
        ? "Format alamat email tidak valid."
        : "Please enter a valid email address.";
    }
    if (code === "auth/unauthorized-domain") {
      return isId
        ? "Domain aplikasi ini belum masuk Authorized Domains di Firebase Auth."
        : "This domain is not in Firebase Authorized Domains yet.";
    }
    if (code === "auth/operation-not-supported-in-this-environment") {
      return isId
        ? "Login popup Google tidak didukung di WebView ini. Silakan login menggunakan Email & Kata Sandi."
        : "Google popup sign-in is not supported in this WebView. Please sign in with Email & Password.";
    }
    return err instanceof Error
      ? err.message
      : isId
        ? "Gagal masuk ke akun."
        : "Authentication failed.";
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg("");
    setInfoMsg("");
    setLoadingGoogle(true);
    try {
      if (isAndroidWebView()) {
        try {
          await signInWithPopup(auth, googleProvider);
          return;
        } catch (popupErr) {
          const code = (popupErr as { code?: string })?.code || "";
          if (
            code === "auth/popup-blocked" ||
            code === "auth/operation-not-supported-in-this-environment"
          ) {
            await signInWithRedirect(auth, googleProvider);
            return;
          }
          throw popupErr;
        }
      }
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || "";
      if (code === "auth/popup-blocked") {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setErrorMsg(mapAuthError(redirectErr));
          return;
        }
      }
      setErrorMsg(mapAuthError(err));
    } finally {
      setLoadingGoogle(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setInfoMsg("");
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg(
        isId
          ? "Harap isi email dan kata sandi."
          : "Please enter your email and password."
      );
      return;
    }

    setLoadingEmail(true);
    try {
      if (mode === "register") {
        const cred = await createUserWithEmailAndPassword(
          auth,
          trimmedEmail,
          password
        );
        const trimmedName = name.trim() || trimmedEmail.split("@")[0];
        await updateProfile(cred.user, { displayName: trimmedName });
        await sendEmailVerification(cred.user);
        setInfoMsg(
          isId
            ? "Akun berhasil dibuat! Silakan cek inbox email untuk verifikasi."
            : "Account created! Please check your inbox to verify your email."
        );
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err) {
      setErrorMsg(mapAuthError(err));
    } finally {
      setLoadingEmail(false);
    }
  };

  const handleResendVerification = async () => {
    if (!unverifiedUser) return;
    setErrorMsg("");
    setInfoMsg("");
    setLoadingEmail(true);
    try {
      await sendEmailVerification(unverifiedUser);
      setInfoMsg(
        isId
          ? "Link verifikasi baru sudah dikirim ke email kamu."
          : "A new verification email has been sent."
      );
    } catch (err) {
      setErrorMsg(mapAuthError(err));
    } finally {
      setLoadingEmail(false);
    }
  };

  const handleCheckVerified = async () => {
    setErrorMsg("");
    setLoadingEmail(true);
    try {
      await onVerifiedRefresh();
      if (auth.currentUser && !auth.currentUser.emailVerified) {
        setErrorMsg(
          isId
            ? "Email belum terverifikasi. Pastikan kamu sudah klik link di email."
            : "Email is not verified yet. Please click the verification link in your inbox."
        );
      }
    } catch (err) {
      setErrorMsg(mapAuthError(err));
    } finally {
      setLoadingEmail(false);
    }
  };

  return (
    <div className="min-h-dvh w-screen bg-[#fafafa] dark:bg-[#0b0b0d] text-[#09090b] dark:text-[#f4f4f5] flex flex-col justify-between overflow-y-auto">
      {/* Top Bar */}
      <header className="safe-top h-14 px-4 sm:px-6 border-b border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <VNNeoEmblem className="w-6 h-6" />
          <span className="font-semibold text-[15px] tracking-tight whitespace-nowrap">
            VN NEO
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <AnchoredSelect<LanguageMode>
            value={language}
            onChange={onChangeLanguage}
            ariaLabel="Language"
            align="right"
            compact
            options={[
              { value: "id", label: "Indonesia" },
              { value: "en", label: "English" },
            ]}
          />
          <button
            type="button"
            onClick={onToggleTheme}
            className="w-10 h-10 flex items-center justify-center rounded-full border border-black/[0.08] dark:border-white/[0.1] text-[#52525b] dark:text-[#a1a1aa] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
            aria-label="Toggle theme"
          >
            {resolvedDark ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Auth Container */}
      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-[388px]">
          {unverifiedUser ? (
            <div className="rounded-[32px] bg-white dark:bg-[#141417] border border-black/[0.1] dark:border-white/[0.1] p-6 space-y-5 text-center">
              <div className="w-12 h-12 rounded-full bg-black/[0.05] dark:bg-white/[0.07] mx-auto flex items-center justify-center">
                <MailCheck className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg font-semibold">
                  {isId ? "Verifikasi Email Kamu" : "Verify Your Email"}
                </h1>
                <p className="text-[12.5px] text-[#71717a] dark:text-[#a1a1aa] leading-relaxed">
                  {isId
                    ? `Kami sudah mengirim link verifikasi ke `
                    : `We sent a verification link to `}
                  <span className="font-medium text-[#09090b] dark:text-white">
                    {unverifiedUser.email}
                  </span>
                  {isId
                    ? `. Buka inbox kamu dan klik link tersebut untuk masuk.`
                    : `. Check your inbox and click the link to continue.`}
                </p>
              </div>

              {errorMsg && (
                <div className="rounded-[24px] bg-red-500/10 border border-red-500/25 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 text-left">
                  {errorMsg}
                </div>
              )}

              {infoMsg && (
                <div className="rounded-[24px] bg-black/[0.05] dark:bg-white/[0.07] border border-black/10 dark:border-white/15 px-4 py-2.5 text-xs text-[#09090b] dark:text-[#f4f4f5] text-left">
                  {infoMsg}
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleCheckVerified}
                  disabled={loadingEmail}
                  className="w-full min-h-[44px] rounded-full bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] text-sm font-medium hover:opacity-90 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {loadingEmail ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  <span>
                    {isId ? "Saya Sudah Verifikasi" : "I've Verified My Email"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={loadingEmail}
                  className="w-full min-h-[40px] rounded-full border border-black/[0.12] dark:border-white/[0.12] text-xs font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  {isId
                    ? "Kirim ulang email verifikasi"
                    : "Resend verification email"}
                </button>

                <button
                  type="button"
                  onClick={() => signOut(auth)}
                  className="w-full min-h-[40px] rounded-full text-xs text-[#71717a] hover:text-[#09090b] dark:hover:text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>
                    {isId ? "Ganti akun / Keluar" : "Switch account / Sign out"}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="text-center space-y-2">
                <div className="mx-auto w-12 h-12 flex items-center justify-center mb-2">
                  <VNNeoEmblem className="w-10 h-10" />
                </div>
                <h1 className="text-2xl font-semibold tracking-tight text-balance">
                  {mode === "login"
                    ? isId
                      ? "Selamat datang kembali"
                      : "Welcome back"
                    : isId
                      ? "Buat akun VN NEO"
                      : "Create your VN NEO account"}
                </h1>
                <p className="text-[13px] text-[#71717a] dark:text-[#a1a1aa]">
                  {isId
                    ? "Masuk atau daftar agar riwayat obrolan dan preferensi tersimpan aman."
                    : "Sign in or register so your chats and preferences sync securely."}
                </p>
              </div>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loadingGoogle || loadingEmail}
                className="w-full min-h-[46px] rounded-full bg-white dark:bg-[#141417] border border-black/[0.12] dark:border-white/[0.12] hover:bg-[#f4f4f5] dark:hover:bg-[#1b1b20] text-[14px] font-medium flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                {loadingGoogle ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <GoogleIcon />
                )}
                <span>
                  {mode === "login"
                    ? isId
                      ? "Lanjutkan dengan Google"
                      : "Continue with Google"
                    : isId
                      ? "Daftar dengan Google"
                      : "Sign up with Google"}
                </span>
              </button>

              <div className="relative flex items-center">
                <div className="flex-1 border-t border-black/[0.08] dark:border-white/[0.08]" />
                <span className="px-3 text-[11.5px] text-[#71717a]">
                  {isId ? "atau pakai email" : "or with email"}
                </span>
                <div className="flex-1 border-t border-black/[0.08] dark:border-white/[0.08]" />
              </div>

              <div className="flex justify-center">
                <SegmentedControl<"login" | "register">
                  value={mode}
                  onChange={(next) => {
                    setMode(next);
                    setErrorMsg("");
                    setInfoMsg("");
                  }}
                  options={[
                    { value: "login", label: isId ? "Masuk" : "Log in" },
                    {
                      value: "register",
                      label: isId ? "Daftar Baru" : "Sign up",
                    },
                  ]}
                />
              </div>

              <form onSubmit={handleEmailSubmit} className="space-y-3">
                {mode === "register" && (
                  <div>
                    <label className="block text-xs font-medium text-[#52525b] dark:text-[#a1a1aa] mb-1 px-1">
                      {isId ? "Nama panggilan" : "Full name"}
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={isId ? "Contoh: Kevin" : "e.g. Alex"}
                      maxLength={80}
                      className="w-full h-11 rounded-full bg-white dark:bg-[#141417] border border-black/[0.12] dark:border-white/[0.12] px-4 text-sm focus:outline-none focus:border-black/35 dark:focus:border-white/35"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#52525b] dark:text-[#a1a1aa] mb-1 px-1">
                    {isId ? "Alamat email" : "Email address"}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@gmail.com"
                    autoComplete="email"
                    required
                    className="w-full h-11 rounded-full bg-white dark:bg-[#141417] border border-black/[0.12] dark:border-white/[0.12] px-4 text-sm focus:outline-none focus:border-black/35 dark:focus:border-white/35"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#52525b] dark:text-[#a1a1aa] mb-1 px-1">
                    {isId ? "Kata sandi" : "Password"}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        isId ? "Minimal 6 karakter" : "At least 6 characters"
                      }
                      autoComplete={
                        mode === "login" ? "current-password" : "new-password"
                      }
                      minLength={6}
                      required
                      className="w-full h-11 rounded-full bg-white dark:bg-[#141417] border border-black/[0.12] dark:border-white/[0.12] pl-4 pr-11 text-sm focus:outline-none focus:border-black/35 dark:focus:border-white/35"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-[#71717a] hover:text-[#09090b] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div className="rounded-[24px] bg-red-500/10 border border-red-500/25 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 leading-relaxed">
                    {errorMsg}
                  </div>
                )}

                {infoMsg && (
                  <div className="rounded-[24px] bg-black/[0.05] dark:bg-white/[0.07] border border-black/10 dark:border-white/15 px-4 py-2.5 text-xs text-[#09090b] dark:text-[#f4f4f5] leading-relaxed">
                    {infoMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loadingEmail || loadingGoogle}
                  className="w-full min-h-[44px] rounded-full bg-[#09090b] dark:bg-[#f4f4f5] text-white dark:text-[#0b0b0d] text-sm font-semibold hover:opacity-90 transition-opacity flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {loadingEmail && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {mode === "login"
                      ? isId
                        ? "Masuk"
                        : "Log in"
                      : isId
                        ? "Buat Akun"
                        : "Create account"}
                  </span>
                </button>
              </form>
            </div>
          )}
        </div>
      </main>

      <footer className="safe-bottom py-4 px-4 text-center text-xs text-[#71717a]">
        VN NEO ·{" "}
        {isId
          ? "Data tersimpan aman di akun Anda"
          : "Your chats sync securely to your account"}
      </footer>
    </div>
  );
};
