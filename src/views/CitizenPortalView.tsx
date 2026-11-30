import React, { useState } from "react";
import { motion } from "motion/react";
import {
  ApiNotification,
  ApiTicket,
  SessionUser,
  ViewPath,
} from "../types/civic";
import { ResilientImage } from "../components/ResilientImage";
import { LOCAL_ASSETS } from "../data/initialData";
import {
  formatRelativeTime,
  formatSlaCountdown,
  statusDisplayLabel,
} from "../lib/api";

interface CitizenPortalViewProps {
  currentUser: SessionUser | null;
  tickets: ApiTicket[];
  notifications: ApiNotification[];
  onOpenAuth: () => void;
  onVerifyDecision: (
    ticketId: string,
    decision: "confirm" | "reopen",
    note?: string
  ) => Promise<void>;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
}

export const CitizenPortalView: React.FC<CitizenPortalViewProps> = ({
  currentUser,
  tickets,
  notifications,
  onOpenAuth,
  onVerifyDecision,
  onNavigate,
}) => {
  const [filter, setFilter] = useState<"mine" | "fixed" | "verified" | "all">(
    currentUser ? "mine" : "all"
  );
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const myTickets = currentUser
    ? tickets.filter((t) => t.reporterId === currentUser.id)
    : tickets.filter((t) => t.reporterId === "usr-cit-1");

  const awaitingSignOff = tickets.filter((t) => t.status === "fixed");

  const visibleTickets = tickets.filter((t) => {
    const matchesTab =
      filter === "all"
        ? true
        : filter === "mine"
        ? currentUser
          ? t.reporterId === currentUser.id
          : t.reporterId === "usr-cit-1"
        : filter === "fixed"
        ? t.status === "fixed"
        : t.status === "citizen_verified";

    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      t.code.toLowerCase().includes(q) ||
      t.title.toLowerCase().includes(q) ||
      t.address.toLowerCase().includes(q);
    return matchesTab && matchesSearch;
  });

  const handleDecision = async (
    ticketId: string,
    decision: "confirm" | "reopen"
  ) => {
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    setBusyId(ticketId);
    setActionErr(null);
    try {
      await onVerifyDecision(ticketId, decision);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-8"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
            Citizen Dashboard &amp; Verification Feed
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            {currentUser ? currentUser.name : "Ward 7 Citizen Dashboard"}
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            Monitor your reported street issues, review live status timelines,
            and confirm or reopen completed repairs.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0 flex-wrap">
          {!currentUser && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-4 py-2.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-semibold transition-colors whitespace-nowrap"
            >
              Sign In with Phone Code
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate("ai-camera-studio")}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary text-sm font-semibold hover:brightness-110 transition-all whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-lg">photo_camera</span>
            <span>Report New Issue</span>
          </button>
        </div>
      </div>

      {actionErr && (
        <div className="p-4 rounded-xl bg-error-container/30 border border-error/40 text-xs text-error">
          {actionErr}
        </div>
      )}

      {/* Citizen Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">My Reported Issues</span>
          <div className="font-display text-3xl font-bold text-on-surface mt-2 tabular-nums">
            {myTickets.length}
          </div>
          <span className="text-xs text-primary mt-1 block">
            {currentUser ? "Linked to verified phone" : "Showing Aarav Sharma (+91 98110 10402)"}
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">
            Awaiting Citizen Confirmation
          </span>
          <div className="font-display text-3xl font-bold text-secondary mt-2 tabular-nums">
            {awaitingSignOff.length}
          </div>
          <span className="text-xs text-on-surface-variant mt-1 block">
            Officer after-photos ready for review
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">
            Verified Completed
          </span>
          <div className="font-display text-3xl font-bold text-tertiary mt-2 tabular-nums">
            {tickets.filter((t) => t.status === "citizen_verified").length}
          </div>
          <span className="text-xs text-tertiary mt-1 block">
            Closed with resident confirmation
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">Unread Alerts</span>
          <div className="font-display text-3xl font-bold text-on-surface mt-2 tabular-nums">
            {notifications.filter((n) => !n.isRead).length}
          </div>
          <span className="text-xs text-on-surface-variant mt-1 block">
            Status &amp; escalation updates
          </span>
        </div>
      </div>

      {/* Pending Verification Spotlight */}
      {awaitingSignOff.length > 0 && (
        <section className="p-6 rounded-2xl bg-surface-container-low border border-tertiary/30 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-tertiary">
              Citizen Confirmation Required
            </span>
            <h2 className="font-display text-xl font-semibold text-on-surface mt-0.5">
              {awaitingSignOff[0].code} — {awaitingSignOff[0].title} at{" "}
              {awaitingSignOff[0].address}
            </h2>
            <p className="text-sm text-on-surface-variant mt-1">
              {awaitingSignOff[0].aiVerify?.reason ||
                "After-repair photo uploaded. Inspect and confirm or reopen."}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() =>
                onNavigate("ai-verification-studio", awaitingSignOff[0].id)
              }
              className="px-4 py-2 rounded-xl bg-surface-container-high text-xs font-semibold text-on-surface hover:bg-surface-bright transition-colors whitespace-nowrap"
            >
              Inspect Before/After
            </button>
            <button
              type="button"
              disabled={busyId === awaitingSignOff[0].id}
              onClick={() => handleDecision(awaitingSignOff[0].id, "confirm")}
              className="px-4 py-2 rounded-xl bg-tertiary text-on-tertiary text-xs font-semibold hover:brightness-110 disabled:opacity-50 transition-all whitespace-nowrap"
            >
              Confirm Fixed
            </button>
            <button
              type="button"
              disabled={busyId === awaitingSignOff[0].id}
              onClick={() => handleDecision(awaitingSignOff[0].id, "reopen")}
              className="px-4 py-2 rounded-xl bg-error-container/50 text-error text-xs font-semibold hover:bg-error-container/80 disabled:opacity-50 transition-all whitespace-nowrap"
            >
              Reopen
            </button>
          </div>
        </section>
      )}

      {/* Tickets + Notifications Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-surface-container-lowest w-fit flex-wrap">
              {[
                { id: "mine", label: "My Tickets" },
                { id: "fixed", label: "Awaiting Sign-Off" },
                { id: "verified", label: "Citizen Verified" },
                { id: "all", label: "All Ward 7" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id as typeof filter)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    filter === tab.id
                      ? "bg-primary-container text-on-primary-container"
                      : "text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-64">
              <span className="material-symbols-outlined text-outline text-lg absolute left-3 top-1/2 -translate-y-1/2">
                search
              </span>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code or street..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {visibleTickets.map((t) => (
              <div
                key={t.id}
                className="p-4 rounded-xl bg-surface-container hover:bg-surface-container-high/80 transition-all flex flex-col sm:flex-row gap-4 justify-between"
              >
                <div className="flex gap-4 min-w-0">
                  <div className="w-20 h-16 rounded-lg overflow-hidden shrink-0 bg-surface-container-lowest">
                    <ResilientImage
                      src={t.beforePhotoUrl}
                      fallbackSrc={LOCAL_ASSETS.potholeBefore}
                      alt={t.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-primary">
                        {t.code}
                      </span>
                      <span className="text-xs font-semibold text-on-surface truncate">
                        {t.title}
                      </span>
                      <span className="text-[11px] font-mono text-secondary tabular-nums">
                        Priority {t.priorityScore}
                      </span>
                    </div>
                    <p className="text-xs text-on-surface-variant mt-0.5 truncate">
                      {t.address} • {t.departmentName}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-outline mt-1.5 tabular-nums">
                      <span>{statusDisplayLabel(t.status)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatSlaCountdown(t.deadlineAt, t.status)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{t.reportsCount} report(s)</span>
                    </div>
                  </div>
                </div>

                <div className="flex sm:flex-col items-end justify-between shrink-0 gap-2">
                  <span className="text-[11px] font-mono text-outline tabular-nums">
                    {formatRelativeTime(t.createdAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate("ticket-tracker-and-timeline", t.id)
                    }
                    className="text-xs font-semibold text-primary hover:text-primary-fixed whitespace-nowrap"
                  >
                    Open Timeline →
                  </button>
                </div>
              </div>
            ))}

            {visibleTickets.length === 0 && (
              <div className="py-10 text-center text-xs text-on-surface-variant">
                No matching reports found in this view.
              </div>
            )}
          </div>
        </section>

        {/* Notifications Panel */}
        <section className="lg:col-span-4 p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4 h-fit">
          <h2 className="font-display text-lg font-semibold text-on-surface">
            Recent Status Notifications
          </h2>
          <div className="flex flex-col gap-2.5 max-h-[520px] overflow-y-auto">
            {notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() =>
                  n.ticketId &&
                  onNavigate("ticket-tracker-and-timeline", n.ticketId)
                }
                className="w-full text-left p-3 rounded-xl bg-surface-container hover:bg-surface-container-high transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-on-surface">
                    {n.title}
                  </span>
                  <span className="text-[11px] font-mono text-outline">
                    {formatRelativeTime(n.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-on-surface-variant mt-1 leading-relaxed">
                  {n.message}
                </p>
              </button>
            ))}
          </div>
        </section>
      </div>
    </motion.div>
  );
};
