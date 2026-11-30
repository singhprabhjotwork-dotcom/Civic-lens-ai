import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { ResilientImage } from "../components/ResilientImage";
import { LOCAL_ASSETS } from "../data/initialData";
import {
  apiJson,
  formatRelativeTime,
  formatSlaCountdown,
  issueTypeLabel,
  statusDisplayLabel,
} from "../lib/api";
import {
  ApiTicket,
  SessionUser,
  TicketEventItem,
  TicketReportItem,
  ViewPath,
} from "../types/civic";

interface TicketTrackerViewProps {
  currentUser: SessionUser | null;
  tickets: ApiTicket[];
  selectedTicketId: string | null;
  onSelectTicket: (id: string) => void;
  onOpenAuth: () => void;
  onVerifyDecision: (
    ticketId: string,
    decision: "confirm" | "reopen",
    note?: string
  ) => Promise<void>;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
}

export const TicketTrackerView: React.FC<TicketTrackerViewProps> = ({
  currentUser,
  tickets,
  selectedTicketId,
  onSelectTicket,
  onOpenAuth,
  onVerifyDecision,
  onNavigate,
}) => {
  const activeTicket =
    tickets.find((t) => t.id === selectedTicketId || t.code === selectedTicketId) ||
    tickets[0] ||
    null;

  const [detailLoading, setDetailLoading] = useState(false);
  const [events, setEvents] = useState<TicketEventItem[]>([]);
  const [reports, setReports] = useState<TicketReportItem[]>([]);
  const [sliderPos, setSliderPos] = useState(50);
  const [copiedLink, setCopiedLink] = useState(false);
  const [reopenNote, setReopenNote] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeTicket) return;
    let cancelled = false;
    setDetailLoading(true);
    apiJson<{
      ticket: ApiTicket;
      events: TicketEventItem[];
      reports: TicketReportItem[];
    }>(`/api/tickets/${encodeURIComponent(activeTicket.id)}`)
      .then((res) => {
        if (cancelled) return;
        setEvents(res.events);
        setReports(res.reports);
      })
      .catch(() => {
        if (!cancelled) {
          setEvents([]);
          setReports([]);
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTicket?.id, activeTicket?.updatedAt]);

  const handleCopyShareLink = async () => {
    if (!activeTicket) return;
    const url = `${window.location.origin}/?ticket=${encodeURIComponent(
      activeTicket.code
    )}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleReopen = async () => {
    if (!activeTicket) return;
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      await onVerifyDecision(
        activeTicket.id,
        "reopen",
        reopenNote.trim() || "Issue still present; SLA deadline reset."
      );
      setReopenNote("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not reopen ticket.");
    } finally {
      setActionBusy(false);
    }
  };

  if (!activeTicket) {
    return (
      <div className="p-8 rounded-2xl bg-surface-container-low text-center text-sm text-on-surface-variant">
        No tickets available to inspect.
      </div>
    );
  }

  const canReopen =
    activeTicket.status === "fixed" || activeTicket.status === "citizen_verified";

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
            Tamper-Evident Civic Ledger &amp; Repair Proof
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            Complaint Tracking
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            Follow every status transition, inspect merged neighbor reports,
            slide between before/after photos, and share or reopen resolved
            complaints.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <select
            value={activeTicket.id}
            onChange={(e) => onSelectTicket(e.target.value)}
            aria-label="Select ticket to track"
            className="px-3.5 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30 text-xs font-mono text-on-surface"
          >
            {tickets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.code} — {t.title}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleCopyShareLink}
            className="px-4 py-2.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-base text-primary">
              {copiedLink ? "check" : "share"}
            </span>
            <span>{copiedLink ? "Share Link Copied" : "Copy Share Link"}</span>
          </button>
        </div>
      </div>

      {/* Top Ticket Banner */}
      <div className="p-6 rounded-2xl bg-surface-container-low shadow-xl grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
        <div className="md:col-span-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-sm font-bold text-primary">
              {activeTicket.code}
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-primary/20 text-primary text-[11px] font-semibold">
              {statusDisplayLabel(activeTicket.status)}
            </span>
            {activeTicket.escalationLevel > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-error-container/50 text-error text-[11px] font-semibold">
                Escalation L{activeTicket.escalationLevel}
              </span>
            )}
          </div>
          <h2 className="font-display text-2xl font-bold text-on-surface mt-1">
            {activeTicket.title}
          </h2>
          <p className="text-xs text-on-surface-variant mt-1">
            {activeTicket.address} • {issueTypeLabel(activeTicket.issueType)} •{" "}
            {activeTicket.departmentName}
          </p>
        </div>

        <div className="p-3 rounded-xl bg-surface-container-lowest">
          <span className="text-[11px] text-outline block">Priority &amp; Merges</span>
          <span className="font-display text-xl font-bold text-secondary tabular-nums">
            {activeTicket.priorityScore} pts
          </span>
          <span className="block text-[11px] text-on-surface-variant tabular-nums">
            {activeTicket.reportsCount} report(s) · Severity {activeTicket.severity}/5
          </span>
        </div>

        <div className="p-3 rounded-xl bg-surface-container-lowest">
          <span className="text-[11px] text-outline block">Repair Deadline</span>
          <span className="font-display text-xl font-bold text-tertiary tabular-nums">
            {formatSlaCountdown(activeTicket.deadlineAt, activeTicket.status)}
          </span>
          <span className="block text-[11px] text-on-surface-variant truncate">
            {activeTicket.assignedOfficerName || "Awaiting officer assignment"}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Before / After Slider + Complaint Copy */}
        <div className="lg:col-span-6 flex flex-col gap-6">
          <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-on-surface">
                {activeTicket.afterPhotoUrl
                  ? "Before / After Inspection Slider"
                  : "Reported Condition Photo"}
              </h3>
              <button
                type="button"
                onClick={() =>
                  onNavigate("ai-verification-studio", activeTicket.id)
                }
                className="text-xs font-semibold text-tertiary hover:underline"
              >
                Open Verification Studio →
              </button>
            </div>

            {activeTicket.afterPhotoUrl ? (
              <>
                <div className="relative w-full h-72 rounded-xl overflow-hidden bg-surface-container-lowest select-none">
                  <ResilientImage
                    src={activeTicket.afterPhotoUrl}
                    fallbackSrc={LOCAL_ASSETS.roadAfter}
                    alt="After repair condition"
                    className="w-full h-full object-cover"
                  />
                  <div
                    className="absolute inset-y-0 left-0 overflow-hidden"
                    style={{ width: `${sliderPos}%` }}
                  >
                    <ResilientImage
                      src={activeTicket.beforePhotoUrl}
                      fallbackSrc={LOCAL_ASSETS.potholeBefore}
                      alt="Before repair condition"
                      className="w-full h-full object-cover max-w-none"
                    />
                  </div>
                  <div
                    className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)] pointer-events-none"
                    style={{ left: `${sliderPos}%` }}
                  />
                  <span className="absolute top-3 left-3 px-2 py-0.5 rounded bg-surface-container-lowest/85 text-[10px] font-mono font-bold text-secondary">
                    BEFORE
                  </span>
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded bg-surface-container-lowest/85 text-[10px] font-mono font-bold text-tertiary">
                    AFTER
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sliderPos}
                  onChange={(e) => setSliderPos(Number(e.target.value))}
                  aria-label="Before and after comparison slider"
                  className="w-full accent-[#a078ff]"
                />
              </>
            ) : (
              <div className="w-full h-72 rounded-xl overflow-hidden bg-surface-container-lowest">
                <ResilientImage
                  src={activeTicket.beforePhotoUrl}
                  fallbackSrc={LOCAL_ASSETS.potholeBefore}
                  alt="Reported hazard photo"
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            <div className="p-4 rounded-xl bg-surface-container-lowest space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-outline">
                Formal Municipal Complaint Record
              </span>
              <pre className="text-xs font-mono text-on-surface-variant whitespace-pre-wrap leading-relaxed">
                {activeTicket.complaintDraft}
              </pre>
            </div>
          </section>

          {canReopen && (
            <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3 border border-error/25">
              <h3 className="font-display text-base font-semibold text-on-surface">
                Not Fixed Properly? Reopen Ticket
              </h3>
              <p className="text-xs text-on-surface-variant">
                Reopening resets the department SLA deadline and routes the
                issue back to field dispatch.
              </p>
              <input
                type="text"
                value={reopenNote}
                onChange={(e) => setReopenNote(e.target.value)}
                placeholder="Reason for reopening (e.g. patch crumbling, drain still blocked)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
              />
              {actionError && <p className="text-xs text-error">{actionError}</p>}
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleReopen}
                className="w-fit px-4 py-2 rounded-xl bg-error-container/60 hover:bg-error-container text-error text-xs font-semibold transition-colors disabled:opacity-50"
              >
                {actionBusy ? "Reopening..." : "Reopen & Reset SLA Deadline"}
              </button>
            </section>
          )}
        </div>

        {/* Right: Audit Timeline + Merged Reports */}
        <div className="lg:col-span-6 flex flex-col gap-6">
          <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-on-surface">
                Lifecycle Audit Timeline
              </h3>
              <span className="text-[11px] font-mono text-outline">
                {events.length} event(s)
              </span>
            </div>

            {detailLoading ? (
              <div className="space-y-3">
                <div className="h-16 rounded-xl bg-surface-container animate-pulse" />
                <div className="h-16 rounded-xl bg-surface-container animate-pulse" />
              </div>
            ) : (
              <div className="space-y-3">
                {events.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-4 rounded-xl bg-surface-container-lowest border-l-2 border-primary flex flex-col gap-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-on-surface">
                        {statusDisplayLabel(ev.toStatus)} — {ev.actorLabel}
                      </span>
                      <span className="text-[11px] font-mono text-outline tabular-nums">
                        {formatRelativeTime(ev.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-on-surface-variant leading-relaxed">
                      {ev.note}
                    </p>
                    <span className="text-[10px] font-mono text-tertiary">
                      Audit Seal: {ev.auditHash}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3">
            <h3 className="font-display text-base font-semibold text-on-surface">
              Merged Citizen Reports ({reports.length || activeTicket.reportsCount})
            </h3>
            <div className="space-y-2.5">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  className="p-3 rounded-xl bg-surface-container flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-semibold text-on-surface">
                      Reporter {rep.reporterPhoneMasked}
                    </div>
                    <div className="text-xs text-on-surface-variant truncate">
                      {rep.note}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-outline shrink-0">
                    {formatRelativeTime(rep.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </motion.div>
  );
};
