import React, { useRef, useState } from "react";
import { motion } from "motion/react";
import { ResilientImage } from "../components/ResilientImage";
import { LOCAL_ASSETS } from "../data/initialData";
import { statusDisplayLabel } from "../lib/api";
import { ApiTicket, SessionUser, ViewPath } from "../types/civic";

interface AiVerificationStudioViewProps {
  currentUser: SessionUser | null;
  tickets: ApiTicket[];
  selectedTicketId: string | null;
  onSelectTicket: (id: string) => void;
  onOpenAuth: () => void;
  onUploadAfterPhoto: (
    ticketId: string,
    payload: { photoBase64?: string; mimeType?: string; sampleImagePath?: string }
  ) => Promise<void>;
  onVerifyDecision: (
    ticketId: string,
    decision: "confirm" | "reopen",
    note?: string
  ) => Promise<void>;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
}

export const AiVerificationStudioView: React.FC<AiVerificationStudioViewProps> = ({
  currentUser,
  tickets,
  selectedTicketId,
  onSelectTicket,
  onOpenAuth,
  onUploadAfterPhoto,
  onVerifyDecision,
  onNavigate,
}) => {
  const defaultTicket =
    tickets.find((t) => t.id === selectedTicketId) ||
    tickets.find((t) => t.status === "fixed") ||
    tickets[0] ||
    null;

  const [sliderPos, setSliderPos] = useState(50);
  const [afterPreview, setAfterPreview] = useState<string | null>(null);
  const [afterBase64, setAfterBase64] = useState<string | null>(null);
  const [afterMime, setAfterMime] = useState("image/jpeg");
  const [sampleAfterPath, setSampleAfterPath] = useState(LOCAL_ASSETS.roadAfter);
  const [citizenNote, setCitizenNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);

  if (!defaultTicket) {
    return (
      <div className="p-8 rounded-2xl bg-surface-container-low text-center text-sm text-on-surface-variant">
        No tickets available for verification.
      </div>
    );
  }

  const isStaff =
    currentUser &&
    ["officer", "senior_officer", "admin"].includes(currentUser.role);

  const handleAfterFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setAfterPreview(dataUrl);
      setAfterBase64(dataUrl);
      setAfterMime(file.type || "image/jpeg");
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitAfterPhoto = async () => {
    if (!isStaff) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await onUploadAfterPhoto(defaultTicket.id, {
        photoBase64: afterBase64 || undefined,
        mimeType: afterMime,
        sampleImagePath: !afterBase64 ? sampleAfterPath : undefined,
      });
      setSuccessMsg(
        "After-repair photo verified and saved. Status moved to Awaiting Citizen — tickets never auto-close without resident confirmation."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload proof.");
    } finally {
      setBusy(false);
    }
  };

  const handleCitizenDecision = async (decision: "confirm" | "reopen") => {
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await onVerifyDecision(
        defaultTicket.id,
        decision,
        citizenNote.trim() || undefined
      );
      setSuccessMsg(
        decision === "confirm"
          ? "Repair confirmed by citizen and cryptographically sealed."
          : "Ticket reopened and SLA deadline reset for crew re-dispatch."
      );
      setCitizenNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification action failed.");
    } finally {
      setBusy(false);
    }
  };

  const displayAfterSrc =
    afterPreview || defaultTicket.afterPhotoUrl || sampleAfterPath;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-tertiary">
            Before / After Visual Diff &amp; Resident Consensus
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            AI Verification Studio
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            Officers upload post-repair proof for automated site-match and
            repair checking. Tickets always wait for the reporting citizen to
            confirm or reopen.
          </p>
        </div>

        <select
          value={defaultTicket.id}
          onChange={(e) => {
            onSelectTicket(e.target.value);
            setAfterPreview(null);
            setAfterBase64(null);
            setSuccessMsg(null);
            setError(null);
          }}
          aria-label="Select ticket to verify"
          className="px-3.5 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30 text-xs font-mono text-on-surface"
        >
          {tickets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.code} ({statusDisplayLabel(t.status)}) — {t.title}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-error-container/30 border border-error/40 text-xs text-error">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="p-4 rounded-xl bg-tertiary-container/20 border border-tertiary/40 text-xs text-tertiary">
          {successMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Side-by-Side & Slider Comparison */}
        <section className="lg:col-span-7 p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="font-mono text-xs font-bold text-primary">
                {defaultTicket.code}
              </span>
              <h2 className="font-display text-xl font-bold text-on-surface">
                {defaultTicket.title} — {defaultTicket.address}
              </h2>
            </div>
            <span className="px-3 py-1 rounded-full bg-surface-container-high text-xs font-semibold text-tertiary">
              {statusDisplayLabel(defaultTicket.status)}
            </span>
          </div>

          {/* Interactive Slider */}
          <div className="relative w-full h-80 rounded-xl overflow-hidden bg-surface-container-lowest select-none">
            <ResilientImage
              src={displayAfterSrc}
              fallbackSrc={LOCAL_ASSETS.roadAfter}
              alt="After repair comparison"
              className="w-full h-full object-cover"
            />
            <div
              className="absolute inset-y-0 left-0 overflow-hidden"
              style={{ width: `${sliderPos}%` }}
            >
              <ResilientImage
                src={defaultTicket.beforePhotoUrl}
                fallbackSrc={LOCAL_ASSETS.potholeBefore}
                alt="Before repair comparison"
                className="w-full h-full object-cover max-w-none"
              />
            </div>
            <div
              className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)] pointer-events-none"
              style={{ left: `${sliderPos}%` }}
            />
            <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded bg-surface-container-lowest/85 text-[11px] font-mono font-bold text-secondary">
              BEFORE REPORT
            </span>
            <span className="absolute top-3 right-3 px-2.5 py-0.5 rounded bg-surface-container-lowest/85 text-[11px] font-mono font-bold text-tertiary">
              AFTER PROOF
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={100}
            value={sliderPos}
            onChange={(e) => setSliderPos(Number(e.target.value))}
            aria-label="Before and after comparison position"
            className="w-full accent-[#4edea3]"
          />

          {/* Side by side thumbnails */}
          <div className="grid grid-cols-2 gap-4">
            <div className="p-3 rounded-xl bg-surface-container-lowest">
              <span className="text-[11px] font-mono text-secondary block mb-2">
                Original Citizen Photo
              </span>
              <div className="h-32 rounded-lg overflow-hidden">
                <ResilientImage
                  src={defaultTicket.beforePhotoUrl}
                  fallbackSrc={LOCAL_ASSETS.potholeBefore}
                  alt="Before repair thumbnail"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            <div className="p-3 rounded-xl bg-surface-container-lowest">
              <span className="text-[11px] font-mono text-tertiary block mb-2">
                Field Crew After Photo
              </span>
              <div className="h-32 rounded-lg overflow-hidden">
                <ResilientImage
                  src={displayAfterSrc}
                  fallbackSrc={LOCAL_ASSETS.roadAfter}
                  alt="After repair thumbnail"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Right: AI Verdict + Officer Upload + Citizen Confirm/Reopen */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* AI Comparison Verdict */}
          <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
              Automated Before / After Verdict
            </span>

            {defaultTicket.aiVerify ? (
              <div className="p-4 rounded-xl bg-surface-container-lowest space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-outline">Same Location Match</span>
                  <span
                    className={`font-semibold ${
                      defaultTicket.aiVerify.samePlace
                        ? "text-tertiary"
                        : "text-error"
                    }`}
                  >
                    {defaultTicket.aiVerify.samePlace ? "Verified Same Site" : "Site Mismatch"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-outline">Repair Assessment</span>
                  <span
                    className={`font-semibold ${
                      defaultTicket.aiVerify.isRepaired
                        ? "text-tertiary"
                        : "text-secondary"
                    }`}
                  >
                    {defaultTicket.aiVerify.isRepaired
                      ? "Defect Resolved"
                      : "Incomplete Repair"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-outline">Verification Confidence</span>
                  <span className="font-mono font-bold text-primary tabular-nums">
                    {defaultTicket.aiVerify.confidence}%
                  </span>
                </div>
                <p className="text-on-surface-variant pt-1 leading-relaxed">
                  {defaultTicket.aiVerify.reason}
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-surface-container-lowest text-xs text-on-surface-variant">
                No after-repair photo has been uploaded for {defaultTicket.code}{" "}
                yet. Officers can upload proof below to trigger automated
                comparison.
              </div>
            )}
          </section>

          {/* Officer Upload After-Photo Panel */}
          <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-on-surface">
                Officer After-Photo Upload
              </h3>
              <span className="text-[11px] font-mono text-outline">
                Officer / Admin
              </span>
            </div>

            {!isStaff ? (
              <div className="p-3.5 rounded-xl bg-surface-container-lowest text-xs text-on-surface-variant flex items-center justify-between gap-2">
                <span>Sign in as an officer to upload after-repair proof.</span>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="px-3 py-1.5 rounded-lg bg-primary-container text-on-primary-container font-semibold shrink-0"
                >
                  Officer Sign-In
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-semibold text-on-surface"
                  >
                    Choose After Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAfterPreview(LOCAL_ASSETS.roadAfter);
                      setAfterBase64(null);
                      setSampleAfterPath(LOCAL_ASSETS.roadAfter);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-surface-container text-xs font-medium text-on-surface-variant hover:text-on-surface"
                  >
                    Use Repaired Road Sample
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleAfterFile}
                    className="hidden"
                  />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSubmitAfterPhoto}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary text-xs font-semibold hover:brightness-110 disabled:opacity-50"
                >
                  {busy
                    ? "Analyzing Before vs After..."
                    : "Upload After Photo & Run AI Check"}
                </button>
              </>
            )}
          </section>

          {/* Citizen Confirmation / Reopen Panel */}
          <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3">
            <h3 className="font-display text-base font-semibold text-on-surface">
              Citizen Confirmation Gate
            </h3>
            <p className="text-xs text-on-surface-variant">
              Automated checks never close tickets alone. The reporting citizen
              must confirm physical completion or reopen the work order.
            </p>
            <input
              type="text"
              value={citizenNote}
              onChange={(e) => setCitizenNote(e.target.value)}
              placeholder="Optional verification note..."
              className="w-full px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy || defaultTicket.status !== "fixed"}
                onClick={() => handleCitizenDecision("confirm")}
                className="py-2.5 rounded-xl bg-tertiary text-on-tertiary text-xs font-semibold hover:brightness-110 disabled:opacity-40"
              >
                Confirm Fixed
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCitizenDecision("reopen")}
                className="py-2.5 rounded-xl bg-error-container/60 text-error text-xs font-semibold hover:bg-error-container disabled:opacity-40"
              >
                Reopen Issue
              </button>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate("ticket-tracker-and-timeline", defaultTicket.id)
              }
              className="text-xs font-semibold text-primary hover:underline text-left pt-1"
            >
              View Full Audit Ledger →
            </button>
          </section>
        </div>
      </div>
    </motion.div>
  );
};
