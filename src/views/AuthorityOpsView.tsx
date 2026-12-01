import React, { useState } from "react";
import { motion } from "motion/react";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  formatSlaCountdown,
  issueTypeLabel,
  statusDisplayLabel,
} from "../lib/api";
import {
  AnalyticsPayload,
  ApiTicket,
  DepartmentScoreItem,
  SessionUser,
  TicketLifecycleStatus,
  ViewPath,
} from "../types/civic";

interface AuthorityOpsViewProps {
  currentUser: SessionUser | null;
  tickets: ApiTicket[];
  scoreboard: DepartmentScoreItem[];
  analytics: AnalyticsPayload | null;
  onOpenAuth: () => void;
  onAssignOfficer: (ticketId: string, officerId: string) => Promise<void>;
  onChangeStatus: (
    ticketId: string,
    status: TicketLifecycleStatus
  ) => Promise<void>;
  onRunEscalation: () => Promise<{ escalatedCount: number; escalatedCodes: string[] }>;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
}

const CHART_COLORS = [
  "#a078ff",
  "#ffb0cd",
  "#4edea3",
  "#d0bcff",
  "#8e95b0",
  "#ffb4ab",
];

export const AuthorityOpsView: React.FC<AuthorityOpsViewProps> = ({
  currentUser,
  tickets,
  scoreboard,
  analytics,
  onOpenAuth,
  onAssignOfficer,
  onChangeStatus,
  onRunEscalation,
  onNavigate,
}) => {
  const [tab, setTab] = useState<"queue" | "escalations" | "scoreboard">("queue");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sweepBusy, setSweepBusy] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isStaff =
    currentUser &&
    ["officer", "senior_officer", "admin"].includes(currentUser.role);

  const priorityQueue = [...tickets].sort(
    (a, b) => b.priorityScore - a.priorityScore
  );
  const escalatedQueue = priorityQueue.filter(
    (t) => t.escalationLevel > 0 || t.isOverdue
  );

  const displayedTickets = tab === "escalations" ? escalatedQueue : priorityQueue;

  const handleAssign = async (ticketId: string, officerId: string) => {
    if (!isStaff) {
      onOpenAuth();
      return;
    }
    setBusyId(ticketId);
    setErrorMsg(null);
    try {
      await onAssignOfficer(ticketId, officerId);
      setBannerMsg("Officer assigned and timeline audit updated.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Assignment failed.");
    } finally {
      setBusyId(null);
    }
  };

  const handleStatus = async (
    ticketId: string,
    status: TicketLifecycleStatus
  ) => {
    if (!isStaff) {
      onOpenAuth();
      return;
    }
    setBusyId(ticketId);
    setErrorMsg(null);
    try {
      await onChangeStatus(ticketId, status);
      setBannerMsg(`Ticket status updated to ${statusDisplayLabel(status)}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setBusyId(null);
    }
  };

  const handleEscalationSweep = async () => {
    if (!isStaff) {
      onOpenAuth();
      return;
    }
    setSweepBusy(true);
    setErrorMsg(null);
    try {
      const res = await onRunEscalation();
      setBannerMsg(
        res.escalatedCount > 0
          ? `Escalated ${res.escalatedCount} overdue ticket(s): ${res.escalatedCodes.join(", ")}`
          : "All overdue tickets are already at maximum escalation level."
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Escalation sweep failed.");
    } finally {
      setSweepBusy(false);
    }
  };

  if (!isStaff) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="max-w-xl mx-auto my-12 p-8 rounded-2xl bg-surface-container-low border border-outline-variant/25 shadow-xl text-center flex flex-col items-center gap-4"
      >
        <div className="w-14 h-14 rounded-2xl bg-error-container/30 text-error flex items-center justify-center">
          <span className="material-symbols-outlined text-3xl">shield</span>
        </div>
        <h1 className="font-display text-2xl font-bold text-on-surface">
          Authorized Municipal Staff Only
        </h1>
        <p className="text-sm text-on-surface-variant leading-relaxed">
          {currentUser
            ? `Your account (${currentUser.name}) has Citizen access. Officer Operations requires an authorized Municipal Officer, Senior Officer, or Administrator role.`
            : "Please sign in with an authorized Officer or Administrator mobile number to manage ward dispatches and SLA escalations."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          {!currentUser && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-5 py-2.5 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold"
            >
              Verify Mobile Number
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate("overview-and-landing")}
            className="px-5 py-2.5 rounded-xl bg-surface-container-high text-on-surface text-xs font-semibold"
          >
            Return to Overview
          </button>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-8"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-error">
            Municipal Operations, Escalation &amp; Scoreboard
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            Authority Dashboard
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            Priority-ranked dispatch queue, officer assignments, L1–L3 overdue
            escalations, ward analytics, and public departmental rankings.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {!isStaff && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-4 py-2.5 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold whitespace-nowrap"
            >
              Sign In as Officer / Admin
            </button>
          )}
          <button
            type="button"
            disabled={sweepBusy}
            onClick={handleEscalationSweep}
            className="px-4 py-2.5 rounded-xl bg-error-container/60 hover:bg-error-container text-error text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-base">
              notification_important
            </span>
            <span>
              {sweepBusy ? "Running Sweep..." : "Run Overdue Escalation Sweep"}
            </span>
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="p-4 rounded-xl bg-tertiary-container/20 border border-tertiary/40 text-xs text-tertiary">
          {bannerMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-4 rounded-xl bg-error-container/30 border border-error/40 text-xs text-error">
          {errorMsg}
        </div>
      )}

      {/* Command KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">Total Ward Tickets</span>
          <div className="font-display text-3xl font-bold text-on-surface mt-2 tabular-nums">
            {analytics?.totals.totalTickets ?? tickets.length}
          </div>
          <span className="text-xs text-primary mt-1 block tabular-nums">
            {analytics?.totals.totalReportsMerged ?? 0} citizen reports merged
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">Overdue SLA Breach</span>
          <div className="font-display text-3xl font-bold text-error mt-2 tabular-nums">
            {analytics?.totals.overdueCount ??
              tickets.filter((t) => t.isOverdue).length}
          </div>
          <span className="text-xs text-on-surface-variant mt-1 block tabular-nums">
            {analytics?.totals.escalatedCount ?? 0} escalated L1–L3
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">Awaiting Citizen</span>
          <div className="font-display text-3xl font-bold text-secondary mt-2 tabular-nums">
            {analytics?.totals.awaitingCitizenCount ??
              tickets.filter((t) => t.status === "fixed").length}
          </div>
          <span className="text-xs text-on-surface-variant mt-1 block">
            Pending resident confirm/reopen
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-xs text-on-surface-variant">Citizen Verified</span>
          <div className="font-display text-3xl font-bold text-tertiary mt-2 tabular-nums">
            {analytics?.totals.verifiedCount ??
              tickets.filter((t) => t.status === "citizen_verified").length}
          </div>
          <span className="text-xs text-tertiary mt-1 block">
            Sealed closures
          </span>
        </div>
      </div>

      {/* Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl">
          <h2 className="font-display text-lg font-semibold text-on-surface mb-4">
            Tickets by Lifecycle Status
          </h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics?.byStatus || []}>
                <XAxis
                  dataKey="status"
                  tick={{ fill: "#8e95b0", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "#8e95b0", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#141925",
                    border: "1px solid rgba(142,149,176,0.2)",
                    borderRadius: "12px",
                    fontSize: "12px",
                    color: "#dfe2f1",
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {(analytics?.byStatus || []).map((_entry, idx) => (
                    <Cell
                      key={idx}
                      fill={CHART_COLORS[idx % CHART_COLORS.length]}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl">
          <h2 className="font-display text-lg font-semibold text-on-surface mb-4">
            Tickets by Issue Category
          </h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics?.byType || []}>
                <XAxis
                  dataKey="type"
                  tick={{ fill: "#8e95b0", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "#8e95b0", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#141925",
                    border: "1px solid rgba(142,149,176,0.2)",
                    borderRadius: "12px",
                    fontSize: "12px",
                    color: "#dfe2f1",
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {(analytics?.byType || []).map((_entry, idx) => (
                    <Cell
                      key={idx}
                      fill={CHART_COLORS[(idx + 2) % CHART_COLORS.length]}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Tabs: Priority Queue | Escalations | Department Scoreboard */}
      <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-surface-container-lowest">
            {[
              { id: "queue", label: `Priority Queue (${priorityQueue.length})` },
              {
                id: "escalations",
                label: `Escalations & Overdue (${escalatedQueue.length})`,
              },
              { id: "scoreboard", label: "Department Scoreboard" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? "bg-primary-container text-on-primary-container"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {currentUser && (
            <span className="text-xs font-mono text-tertiary">
              Role: {currentUser.role.replace("_", " ").toUpperCase()}
            </span>
          )}
        </div>

        {tab === "scoreboard" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-outline-variant/25 text-outline uppercase tracking-wider">
                  <th className="py-3 pr-4">Rank</th>
                  <th className="py-3 pr-4">Department</th>
                  <th className="py-3 pr-4">Verified Fix Rate</th>
                  <th className="py-3 pr-4">Median Hours</th>
                  <th className="py-3 pr-4">Overdue</th>
                  <th className="py-3 pr-4">Reopen Rate</th>
                  <th className="py-3 text-right">Composite Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/15">
                {scoreboard.map((dept) => (
                  <tr key={dept.departmentId}>
                    <td className="py-3.5 pr-4 font-mono font-bold text-primary">
                      #{dept.rank}
                    </td>
                    <td className="py-3.5 pr-4 font-semibold text-on-surface">
                      {dept.departmentName}
                    </td>
                    <td className="py-3.5 pr-4 font-mono text-tertiary tabular-nums">
                      {dept.verifiedFixRate}% ({dept.verifiedCount}/{dept.totalTickets})
                    </td>
                    <td className="py-3.5 pr-4 font-mono tabular-nums">
                      {dept.medianHoursToFix}h
                    </td>
                    <td className="py-3.5 pr-4 font-mono text-error tabular-nums">
                      {dept.overdueCount}
                    </td>
                    <td className="py-3.5 pr-4 font-mono tabular-nums">
                      {dept.reopenRate}%
                    </td>
                    <td className="py-3.5 text-right font-display text-base font-bold text-tertiary tabular-nums">
                      {dept.compositeScore.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-outline-variant/25 text-outline uppercase tracking-wider">
                  <th className="py-3 pr-4">Ticket</th>
                  <th className="py-3 pr-4">Priority</th>
                  <th className="py-3 pr-4">Status / SLA</th>
                  <th className="py-3 pr-4">Assigned Officer</th>
                  <th className="py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/15">
                {displayedTickets.slice(0, 15).map((t) => (
                  <tr key={t.id} className="hover:bg-surface-container/40">
                    <td className="py-3.5 pr-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-primary">
                          {t.code}
                        </span>
                        <span className="font-semibold text-on-surface">
                          {t.title}
                        </span>
                      </div>
                      <div className="text-[11px] text-on-surface-variant mt-0.5">
                        {t.address} · {issueTypeLabel(t.issueType)} · {t.reportsCount}{" "}
                        report(s)
                      </div>
                    </td>

                    <td className="py-3.5 pr-4 font-mono tabular-nums">
                      <span className="font-bold text-secondary">
                        P{t.priorityScore}
                      </span>
                      {t.escalationLevel > 0 && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-error-container/50 text-error text-[10px]">
                          L{t.escalationLevel}
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 pr-4">
                      <div className="font-semibold text-on-surface">
                        {statusDisplayLabel(t.status)}
                      </div>
                      <div
                        className={`text-[11px] font-mono tabular-nums ${
                          t.isOverdue ? "text-error" : "text-tertiary"
                        }`}
                      >
                        {formatSlaCountdown(t.deadlineAt, t.status)}
                      </div>
                    </td>

                    <td className="py-3.5 pr-4">
                      <select
                        disabled={!isStaff || busyId === t.id}
                        value={t.assignedOfficerId || ""}
                        onChange={(e) =>
                          e.target.value && handleAssign(t.id, e.target.value)
                        }
                        aria-label={`Assign officer for ${t.code}`}
                        className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface disabled:opacity-60"
                      >
                        <option value="">Unassigned</option>
                        {(analytics?.officers || []).map((off) => (
                          <option key={off.id} value={off.id}>
                            {off.name}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-3.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {(t.status === "submitted" ||
                          t.status === "assigned" ||
                          t.status === "reopened") && (
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleStatus(t.id, "in_progress")}
                            className="px-2.5 py-1.5 rounded-lg bg-primary/20 text-primary font-semibold hover:bg-primary/30 whitespace-nowrap"
                          >
                            Start Work
                          </button>
                        )}
                        {t.status === "in_progress" && (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate("ai-verification-studio", t.id)
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-tertiary-container/30 text-tertiary font-semibold hover:bg-tertiary-container/50 whitespace-nowrap"
                          >
                            Upload After Proof
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate("ticket-tracker-and-timeline", t.id)
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface whitespace-nowrap"
                        >
                          Timeline
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </motion.div>
  );
};
