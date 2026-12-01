import React, { useEffect, useState } from "react";
import { apiJson } from "../lib/api";
import { SessionUser, UserRole } from "../types/civic";

interface OtpLoginModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: SessionUser) => void;
}

const PORTAL_TABS: Array<{
  id: UserRole;
  label: string;
  subtitle: string;
}> = [
  {
    id: "citizen",
    label: "Citizen",
    subtitle: "Register or sign in with your Indian mobile number.",
  },
  {
    id: "officer",
    label: "Officer",
    subtitle: "Authorized Municipal Officers only.",
  },
  {
    id: "senior_officer",
    label: "Senior Officer",
    subtitle: "Authorized Senior Ward & Department Officers only.",
  },
  {
    id: "admin",
    label: "Admin",
    subtitle: "Authorized Super Administrator mobile number only.",
  },
];

function normalizeIndianPhoneInput(raw: string): string | null {
  const cleaned = raw.replace(/[^\d+]/g, "");
  if (/^\+91[6-9]\d{9}$/.test(cleaned)) return cleaned;
  if (/^91[6-9]\d{9}$/.test(cleaned)) return `+${cleaned}`;
  if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
  return null;
}

export const OtpLoginModal: React.FC<OtpLoginModalProps> = ({
  open,
  onClose,
  onAuthenticated,
}) => {
  const [loginPortal, setLoginPortal] = useState<UserRole>("citizen");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [normalizedPhone, setNormalizedPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [resendCooldown, setResendCooldown] = useState(0);
  const [expirySeconds, setExpirySeconds] = useState(0);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || step !== "code") return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
      setExpirySeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, step]);

  if (!open) return null;

  const activePortalMeta =
    PORTAL_TABS.find((t) => t.id === loginPortal) || PORTAL_TABS[0];

  const formatCountdown = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
  };

  const handleSelectPortal = (nextPortal: UserRole) => {
    setLoginPortal(nextPortal);
    setStep("phone");
    setCode("");
    setError(null);
    setInfoMsg(null);
    setResendCooldown(0);
    setExpirySeconds(0);
  };

  const requestOtpCode = async (targetPhone: string, isResend = false) => {
    const res = await apiJson<{
      delivered: boolean;
      phoneMasked?: string;
      expiresInSeconds: number;
      cooldownSeconds?: number;
    }>("/api/auth/request-otp", {
      method: "POST",
      body: JSON.stringify({
        phone: targetPhone,
        loginPortal,
      }),
    });
    setNormalizedPhone(targetPhone);
    setStep("code");
    setCode("");
    setResendCooldown(res.cooldownSeconds ?? 30);
    setExpirySeconds(res.expiresInSeconds ?? 300);
    setInfoMsg(
      isResend
        ? `A new 6-digit SMS OTP has been sent to ${res.phoneMasked || targetPhone}.`
        : `A 6-digit SMS OTP has been sent to ${res.phoneMasked || targetPhone}.`
    );
  };

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (loginPortal === "citizen" && name.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    const validPhone = normalizeIndianPhoneInput(phone);
    if (!validPhone) {
      setError(
        "Enter a valid 10-digit Indian mobile number (e.g. 98XXXXXXXX or +9198XXXXXXXX)."
      );
      return;
    }
    setLoading(true);
    setError(null);
    setInfoMsg(null);
    try {
      await requestOtpCode(validPhone, false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send SMS verification code."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resending) return;
    const validPhone = normalizeIndianPhoneInput(normalizedPhone || phone);
    if (!validPhone) return;
    setResending(true);
    setError(null);
    try {
      await requestOtpCode(validPhone, true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not resend verification code."
      );
    } finally {
      setResending(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = code.replace(/\D/g, "").slice(0, 6);
    if (cleanCode.length !== 6) {
      setError("Enter the 6-digit OTP sent to your mobile number.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{ user: SessionUser }>("/api/auth/verify-otp", {
        method: "POST",
        body: JSON.stringify({
          phone: normalizedPhone || phone,
          code: cleanCode,
          name: loginPortal === "citizen" ? name.trim() : undefined,
          loginPortal,
        }),
      });
      onAuthenticated(res.user);
      setStep("phone");
      setCode("");
      setInfoMsg(null);
      setResendCooldown(0);
      setExpirySeconds(0);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "OTP verification failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="otp-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-surface-container-low border border-outline-variant/40 p-6 shadow-2xl flex flex-col gap-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
              Verified Mobile Access (+91 India)
            </span>
            <h2
              id="otp-modal-title"
              className="font-display text-xl font-bold text-on-surface mt-0.5"
            >
              Sign in with Mobile OTP
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </button>
        </div>

        {/* Role-Separated Portal Tabs */}
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-surface-container-lowest border border-outline-variant/25">
          {PORTAL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectPortal(tab.id)}
              className={`py-2 px-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                loginPortal === tab.id
                  ? "bg-primary-container text-on-primary-container"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="px-3 py-2 rounded-xl bg-surface-container-high/45 border border-outline-variant/20 text-[11px] text-on-surface-variant">
          {activePortalMeta.subtitle}
        </div>

        {step === "phone" ? (
          <form onSubmit={handleRequestOtp} className="flex flex-col gap-4">
            {loginPortal === "citizen" && (
              <div>
                <label
                  htmlFor="otp-name"
                  className="block text-xs font-medium text-on-surface-variant mb-1.5"
                >
                  Full Name
                </label>
                <input
                  id="otp-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="otp-phone"
                className="block text-xs font-medium text-on-surface-variant mb-1.5"
              >
                {loginPortal === "citizen"
                  ? "Indian Mobile Number"
                  : `Authorized ${activePortalMeta.label} Mobile Number`}
              </label>
              <div className="flex items-center rounded-xl bg-surface-container-lowest border border-outline-variant/30 focus-within:border-primary overflow-hidden">
                <span className="px-3 py-2.5 text-xs font-mono font-bold text-primary bg-surface-container-high/70 border-r border-outline-variant/30 select-none">
                  +91
                </span>
                <input
                  id="otp-phone"
                  type="tel"
                  required
                  inputMode="numeric"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="98XXXXXXXX"
                  className="w-full px-3.5 py-2.5 bg-transparent text-sm font-mono text-on-surface focus:outline-none"
                />
              </div>
              <p className="text-[11px] text-on-surface-variant mt-1.5">
                {loginPortal === "citizen"
                  ? "A 6-digit verification code will be sent via SMS to your mobile phone."
                  : "Only pre-authorized municipal numbers can access this portal. Citizens cannot self-register here."}
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-error-container/30 border border-error/40 text-xs text-error">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary text-sm font-semibold hover:brightness-110 disabled:opacity-50 transition-all"
            >
              {loading ? "Sending 6-Digit SMS OTP..." : "Send One-Time Code"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="flex flex-col gap-4">
            {infoMsg && (
              <div className="p-3 rounded-xl bg-surface-container-high/70 border border-outline-variant/30 text-xs text-on-surface-variant">
                {infoMsg}
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="otp-code"
                  className="block text-xs font-medium text-on-surface-variant"
                >
                  Enter 6-Digit OTP for {normalizedPhone || phone}
                </label>
                <span className="text-[11px] font-mono text-tertiary tabular-nums">
                  {expirySeconds > 0
                    ? `Expires ${formatCountdown(expirySeconds)}`
                    : "Expired"}
                </span>
              </div>
              <input
                id="otp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                maxLength={6}
                pattern="\d{6}"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="Enter 6-digit OTP"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-base font-mono tracking-widest text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-error-container/30 border border-error/40 text-xs text-error">
                {error}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-on-surface-variant">
                Didn&apos;t receive the SMS?
              </span>
              <button
                type="button"
                disabled={resendCooldown > 0 || resending}
                onClick={handleResendOtp}
                className="font-semibold text-primary hover:underline disabled:opacity-50 disabled:no-underline tabular-nums"
              >
                {resending
                  ? "Resending..."
                  : resendCooldown > 0
                  ? `Resend OTP in ${resendCooldown}s`
                  : "Resend OTP"}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStep("phone");
                  setError(null);
                  setInfoMsg(null);
                  setCode("");
                }}
                className="px-4 py-3 rounded-xl bg-surface-container-high text-xs font-semibold text-on-surface"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={loading || expirySeconds === 0}
                className="flex-1 py-3 rounded-xl bg-tertiary text-on-tertiary text-sm font-semibold hover:brightness-110 disabled:opacity-50 transition-all"
              >
                {loading ? "Verifying..." : "Verify & Sign In"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
