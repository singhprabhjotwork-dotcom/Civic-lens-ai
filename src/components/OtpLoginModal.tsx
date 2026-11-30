import React, { useState } from "react";
import { apiJson } from "../lib/api";
import { SessionUser } from "../types/civic";

interface OtpLoginModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: SessionUser) => void;
}

const DEMO_ACCOUNTS = [
  { label: "Aarav Sharma", phone: "+919811010402", role: "Citizen" },
  { label: "Officer Rajesh Kumar", phone: "+919811020001", role: "Officer" },
  { label: "Sr. Officer Meera Deshmukh", phone: "+919811030001", role: "Senior Officer" },
  { label: "Commissioner Siddharth Rao", phone: "+919811090001", role: "Admin" },
];

export const OtpLoginModal: React.FC<OtpLoginModalProps> = ({
  open,
  onClose,
  onAuthenticated,
}) => {
  const [phone, setPhone] = useState("+919811010402");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [devCodeHint, setDevCodeHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{
        delivered: boolean;
        expiresInSeconds: number;
        devCode?: string;
      }>("/api/auth/request-otp", {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      setStep("code");
      if (res.devCode) {
        setDevCodeHint(res.devCode);
        setCode(res.devCode);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send code.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{ user: SessionUser }>("/api/auth/verify-otp", {
        method: "POST",
        body: JSON.stringify({ phone, code }),
      });
      onAuthenticated(res.user);
      setStep("phone");
      setCode("");
      setDevCodeHint(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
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
              Verified Identity Access
            </span>
            <h2
              id="otp-modal-title"
              className="font-display text-xl font-bold text-on-surface mt-0.5"
            >
              Sign in with Phone Verification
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

        <div className="grid grid-cols-2 gap-2">
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.phone}
              type="button"
              onClick={() => {
                setPhone(acc.phone);
                setStep("phone");
                setError(null);
              }}
              className={`p-2.5 rounded-xl text-left transition-colors ${
                phone === acc.phone
                  ? "bg-primary/20 ring-1 ring-primary/50 text-on-surface"
                  : "bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container"
              }`}
            >
              <div className="text-xs font-semibold truncate">{acc.label}</div>
              <div className="text-[11px] font-mono text-outline">{acc.role}</div>
            </button>
          ))}
        </div>

        {step === "phone" ? (
          <form onSubmit={handleRequestOtp} className="flex flex-col gap-4">
            <div>
              <label
                htmlFor="otp-phone"
                className="block text-xs font-medium text-on-surface-variant mb-1.5"
              >
                Mobile Phone Number
              </label>
              <input
                id="otp-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919811010402"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm font-mono text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            {error && <p className="text-xs text-error">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary text-sm font-semibold hover:brightness-110 disabled:opacity-50 transition-all"
            >
              {loading ? "Sending 6-Digit Code..." : "Send One-Time Code"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="flex flex-col gap-4">
            {devCodeHint && (
              <div className="p-3 rounded-xl bg-tertiary-container/20 border border-tertiary/40 text-xs text-tertiary">
                Development verification code:{" "}
                <strong className="font-mono text-sm">{devCodeHint}</strong>{" "}
                (valid 5 minutes)
              </div>
            )}
            <div>
              <label
                htmlFor="otp-code"
                className="block text-xs font-medium text-on-surface-variant mb-1.5"
              >
                Enter 6-Digit Code sent to {phone}
              </label>
              <input
                id="otp-code"
                type="text"
                required
                maxLength={6}
                pattern="\d{6}"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-base font-mono tracking-widest text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            {error && <p className="text-xs text-error">{error}</p>}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStep("phone");
                  setError(null);
                }}
                className="px-4 py-3 rounded-xl bg-surface-container-high text-xs font-semibold text-on-surface"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={loading}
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
