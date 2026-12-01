import React, { useCallback, useEffect, useMemo, useState } from "react";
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
  apiJson,
  formatIndianDateTime,
  formatSlaCountdown,
  issueTypeLabel,
  statusDisplayLabel,
} from "../lib/api";
import {
  AdminDepartmentItem,
  AdminOverviewPayload,
  AdminUserItem,
  ApiTicket,
  SessionUser,
  TicketLifecycleStatus,
  UserRole,
  ViewPath,
} from "../types/civic";

interface AdminDashboardViewProps {
  currentUser: SessionUser | null;
  tickets: ApiTicket[];
  onOpenAuth: () => void;
  onAssignOfficer: (ticketId: string, officerId: string) => Promise<void>;
  onChangeStatus: (
    ticketId: string,
    status: TicketLifecycleStatus
  ) => Promise<void>;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
  onRefreshAll: () => Promise<void>;
}

const CHART_COLORS = ["#a078ff", "#ffb0cd", "#4edea3", "#d0bcff", "#8e95b0"];

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  currentUser,
  tickets,
  onOpenAuth,
  onAssignOfficer,
  onChangeStatus,
  onNavigate,
  onRefreshAll,
}) => {
  const [tab, setTab] = useState<
    "overview" | "complaints" | "officers" | "departments" | "audit"
  >("overview");
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [departments, setDepartments] = useState<AdminDepartmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // Filters for Complaints tab
  const [searchId, setSearchId] = useState("");
  const [cityFilter, setCityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [deptFilter, setDeptFilter] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add / Authorize Officer Form
  const [officerName, setOfficerName] = useState("");
  const [officerPhone, setOfficerPhone] = useState("");
  const [officerRole, setOfficerRole] = useState<
    "officer" | "senior_officer" | "admin"
  >("officer");
  const [officerDeptId, setOfficerDeptId] = useState("dept-roads");
  const [officerCity, setOfficerCity] = useState("New Delhi");
  const [creatingOfficer, setCreatingOfficer] = useState(false);

  // Create Department Form
  const [deptName, setDeptName] = useState("");
  const [deptWard, setDeptWard] = useState("Ward 7 - Central Delhi");
  const [deptSla, setDeptSla] = useState(12);
  const [creatingDept, setCreatingDept] = useState(false);

  const loadAdminData = useCallback(async () => {
    if (currentUser?.role !== "admin") {
      setLoading(false);
      return;
    }
    try {
      setErrorMsg(null);
      const [ov, usrRes, deptRes] = await Promise.all([
        apiJson<AdminOverviewPayload>("/api/admin/overview"),
        apiJson<{ users: AdminUserItem[] }>("/api/admin/users"),
        apiJson<{ departments: AdminDepartmentItem[] }>("/api/admin/departments"),
      ]);
      setOverview(ov);
      setUsers(usrRes.users);
      setDepartments(deptRes.departments);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load admin console."
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser?.role]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const uniqueCities = useMemo(() => {
    const s = new Set<string>(["New Delhi"]);
    for (const t of tickets) {
      if (t.city) s.add(t.city);
    }
    return Array.from(s);
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchId.trim().toLowerCase();
    return tickets.filter((t) => {
      if (
        q &&
        !t.code.toLowerCase().includes(q) &&
        !t.title.toLowerCase().includes(q) &&
        !t.address.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (cityFilter !== "all" && (t.city || "New Delhi") !== cityFilter) {
        return false;
      }
      if (statusFilter !== "all" && t.status !== statusFilter) {
        return false;
      }
      if (deptFilter !== "all" && t.departmentId !== deptFilter) {
        return false;
      }
      return true;
    });
  }, [tickets, searchId, cityFilter, statusFilter, deptFilter]);

  const officersList = useMemo(
    () =>
      users.filter((u) =>
        ["officer", "senior_officer", "admin"].includes(u.role)
      ),
    [users]
  );

  if (currentUser?.role !== "admin") {
    return (
      <div className="p-8 rounded-2xl bg-surface-container-low border border-error/30 shadow-xl max-w-2xl mx-auto mt-8 flex flex-col gap-4">
        <div className="flex items-center gap-3 text-error">
          <span className="material-symbols-outlined text-3xl">admin_panel_settings</span>
          <h1 className="font-display text-2xl font-bold text-on-surface">
            Super Administrator Access Required
          </h1>
        </div>
        <p className="text-sm text-on-surface-variant">
          This governance console is restricted to authorized Super Administrators.
          Citizen and standard accounts cannot access user authorization, department management, or system audit logs.
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-4 py-2.5 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold"
          >
            Sign In with Authorized Admin Number
          </button>
          <button
            type="button"
            onClick={() => onNavigate("overview-and-landing")}
            className="px-4 py-2.5 rounded-xl bg-surface-container-high text-on-surface text-xs font-semibold"
          >
            Return to Overview
          </button>
        </div>
      </div>
    );
  }

  const handleAuthorizeOfficer = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingOfficer(true);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      await apiJson("/api/admin/users/officer", {
        method: "POST",
        body: JSON.stringify({
          name: officerName.trim(),
          phone: officerPhone.trim(),
          role: officerRole,
          departmentId: officerRole === "admin" ? null : officerDeptId,
          city: officerCity.trim(),
        }),
      });
      setBannerMsg(
        `Authorized ${officerName.trim()} (${officerPhone.trim()}) as ${officerRole.replace("_", " ")}.`
      );
      setOfficerName("");
      setOfficerPhone("");
      await Promise.all([loadAdminData(), onRefreshAll()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not authorize officer.");
    } finally {
      setCreatingOfficer(false);
    }
  };

  const handleUpdateUser = async (
    userId: string,
    patch: { role?: UserRole; isSuspended?: boolean; departmentId?: string | null }
  ) => {
    setBusyId(userId);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      await apiJson(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setBannerMsg("User access permissions updated and logged.");
      await Promise.all([loadAdminData(), onRefreshAll()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update user.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingDept(true);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      await apiJson("/api/admin/departments", {
        method: "POST",
        body: JSON.stringify({
          name: deptName.trim(),
          ward: deptWard.trim(),
          slaTargetHours: deptSla,
        }),
      });
      setBannerMsg(`Created department '${deptName.trim()}'.`);
      setDeptName("");
      await Promise.all([loadAdminData(), onRefreshAll()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create department.");
    } finally {
      setCreatingDept(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-6"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
            Super Administrator Governance Command • {currentUser.phone}
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            Super Admin Dashboard
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            System-wide governance across Indian wards: authorize municipal officers,
            manage departments, oversee complaints, suspend accounts, and inspect audit logs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => Promise.all([loadAdminData(), onRefreshAll()])}
          className="px-4 py-2.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-semibold flex items-center gap-1.5 w-fit"
        >
          <span className="material-symbols-outlined text-base text-tertiary">
            refresh
          </span>
          <span>Refresh Live Metrics</span>
        </button>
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

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3.5">
        <div className="p-4 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-[11px] text-on-surface-variant">Citizens</span>
          <div className="font-display text-2xl font-bold text-on-surface mt-1 tabular-nums">
            {overview?.stats.totalCitizens ?? 0}
          </div>
          <span className="text-[11px] text-primary">Verified mobile</span>
        </div>

        <div className="p-4 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-[11px] text-on-surface-variant">Officers</span>
          <div className="font-display text-2xl font-bold text-secondary mt-1 tabular-nums">
            {overview?.stats.totalOfficers ?? 0}
          </div>
          <span className="text-[11px] text-on-surface-variant">
            +{overview?.stats.totalAdmins ?? 1} Admin(s)
          </span>
        </div>

        <div className="p-4 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-[11px] text-on-surface-variant">Total Complaints</span>
          <div className="font-display text-2xl font-bold text-on-surface mt-1 tabular-nums">
            {overview?.stats.totalComplaints ?? tickets.length}
          </div>
          <span className="text-[11px] text-on-surface-variant">
            {overview?.stats.pendingComplaints ?? 0} open
          </span>
        </div>

        <div className="p-4 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-[11px] text-on-surface-variant">Resolved / Fixed</span>
          <div className="font-display text-2xl font-bold text-tertiary mt-1 tabular-nums">
            {overview?.stats.resolvedComplaints ?? 0}
          </div>
          <span className="text-[11px] text-tertiary">Citizen trackable</span>
        </div>

        <div className="p-4 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-[11px] text-on-surface-variant">High Priority</span>
          <div className="font-display text-2xl font-bold text-secondary mt-1 tabular-nums">
            {overview?.stats.highPriorityComplaints ?? 0}
          </div>
          <span className="text-[11px] text-error">
            {overview?.stats.overdueComplaints ?? 0} overdue SLA
          </span>
        </div>

        <div className="p-4 rounded-2xl bg-surface-container-low shadow-lg">
          <span className="text-[11px] text-on-surface-variant">Departments</span>
          <div className="font-display text-2xl font-bold text-primary mt-1 tabular-nums">
            {overview?.stats.totalDepartments ?? departments.length}
          </div>
          <span className="text-[11px] text-on-surface-variant">Active SLA units</span>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-xl bg-surface-container-low w-fit flex-wrap">
        {[
          { id: "overview", label: "System Analytics" },
          { id: "complaints", label: `All Complaints (${tickets.length})` },
          { id: "officers", label: `Users & Officers (${users.length})` },
          { id: "departments", label: `Departments (${departments.length})` },
          { id: "audit", label: "Audit Logs" },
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

      {loading && (
        <div className="h-48 rounded-2xl bg-surface-container-low animate-pulse" />
      )}

      {!loading && tab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-6 p-6 rounded-2xl bg-surface-container-low shadow-xl">
            <h2 className="font-display text-lg font-semibold text-on-surface mb-4">
              Complaints by Priority Tier
            </h2>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview?.byPriority || []}>
                  <XAxis
                    dataKey="level"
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
                    {(overview?.byPriority || []).map((_e, idx) => (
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

          <section className="lg:col-span-6 p-6 rounded-2xl bg-surface-container-low shadow-xl">
            <h2 className="font-display text-lg font-semibold text-on-surface mb-4">
              Complaints by City / Municipality
            </h2>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview?.byCity || []}>
                  <XAxis
                    dataKey="city"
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
                  <Bar dataKey="count" radius={[6, 6, 0, 0]} fill="#4edea3" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="lg:col-span-12 p-6 rounded-2xl bg-surface-container-low shadow-xl">
            <h2 className="font-display text-lg font-semibold text-on-surface mb-3">
              Recent Civic Activity
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(overview?.recentEvents || []).slice(0, 6).map((ev) => (
                <div
                  key={ev.id}
                  className="p-3.5 rounded-xl bg-surface-container-lowest flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-primary">
                      {statusDisplayLabel(ev.toStatus)} • {ev.actorLabel}
                    </span>
                    <span className="font-mono text-[11px] text-outline">
                      {formatIndianDateTime(ev.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-on-surface-variant">{ev.note}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {!loading && tab === "complaints" && (
        <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              type="text"
              value={searchId}
              onChange={(e) => setSearchId(e.target.value)}
              placeholder="Search complaint ID, title, or street..."
              className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
            />
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
            >
              <option value="all">All Cities</option>
              {uniqueCities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
            >
              <option value="all">All Statuses</option>
              <option value="submitted">Submitted</option>
              <option value="assigned">Assigned</option>
              <option value="in_progress">In Progress</option>
              <option value="fixed">Awaiting Citizen</option>
              <option value="citizen_verified">Citizen Verified</option>
              <option value="reopened">Reopened</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-outline-variant/25 text-outline uppercase tracking-wider">
                  <th className="py-3 pr-4">Complaint</th>
                  <th className="py-3 pr-4">City &amp; Dept</th>
                  <th className="py-3 pr-4">Status</th>
                  <th className="py-3 pr-4">Assign Officer</th>
                  <th className="py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/15">
                {filteredTickets.slice(0, 30).map((t) => (
                  <tr key={t.id} className="hover:bg-surface-container/40">
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-primary">
                          {t.code}
                        </span>
                        <span className="font-semibold text-on-surface">
                          {t.title}
                        </span>
                      </div>
                      <div className="text-[11px] text-on-surface-variant">
                        {t.address} · {issueTypeLabel(t.issueType)} · P
                        {t.priorityScore}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <div className="text-on-surface">{t.city || "New Delhi"}</div>
                      <div className="text-[11px] text-outline">{t.departmentName}</div>
                    </td>
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-on-surface">
                        {statusDisplayLabel(t.status)}
                      </div>
                      <div
                        className={`text-[11px] font-mono ${
                          t.isOverdue ? "text-error" : "text-tertiary"
                        }`}
                      >
                        {formatSlaCountdown(t.deadlineAt, t.status)}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <select
                        disabled={busyId === t.id}
                        value={t.assignedOfficerId || ""}
                        onChange={async (e) => {
                          if (!e.target.value) return;
                          setBusyId(t.id);
                          try {
                            await onAssignOfficer(t.id, e.target.value);
                            setBannerMsg(`Assigned ${t.code} to officer.`);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
                      >
                        <option value="">Unassigned</option>
                        {officersList.map((off) => (
                          <option key={off.id} value={off.id}>
                            {off.name} ({off.role.replace("_", " ")})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {(t.status === "submitted" ||
                          t.status === "assigned" ||
                          t.status === "reopened") && (
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={async () => {
                              setBusyId(t.id);
                              try {
                                await onChangeStatus(t.id, "in_progress");
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-primary/20 text-primary font-semibold whitespace-nowrap"
                          >
                            Start Work
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate("ticket-tracker-and-timeline", t.id)
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface whitespace-nowrap"
                        >
                          Inspect
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!loading && tab === "officers" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAuthorizeOfficer}
            className="lg:col-span-4 p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4 h-fit"
          >
            <h2 className="font-display text-lg font-semibold text-on-surface">
              Authorize Officer / Admin
            </h2>
            <p className="text-xs text-on-surface-variant">
              Pre-authorize or promote an Indian mobile number (+91) to Officer,
              Senior Officer, or Admin. Citizens cannot self-assign staff roles.
            </p>
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={officerName}
                onChange={(e) => setOfficerName(e.target.value)}
                placeholder="e.g. Inspector Suresh Nair"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
              />
            </div>
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                Mobile Number (+91)
              </label>
              <input
                type="tel"
                required
                value={officerPhone}
                onChange={(e) => setOfficerPhone(e.target.value)}
                placeholder="+9198XXXXXXXX"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs font-mono text-on-surface"
              />
            </div>
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                Authorized Role
              </label>
              <select
                value={officerRole}
                onChange={(e) =>
                  setOfficerRole(
                    e.target.value as "officer" | "senior_officer" | "admin"
                  )
                }
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
              >
                <option value="officer">Municipal Officer</option>
                <option value="senior_officer">Senior Officer</option>
                <option value="admin">Administrator</option>
              </select>
            </div>
            {officerRole !== "admin" && (
              <div>
                <label className="block text-xs text-on-surface-variant mb-1">
                  Assigned Department
                </label>
                <select
                  value={officerDeptId}
                  onChange={(e) => setOfficerDeptId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                City / Municipality
              </label>
              <input
                type="text"
                value={officerCity}
                onChange={(e) => setOfficerCity(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
              />
            </div>
            <button
              type="submit"
              disabled={creatingOfficer}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary text-xs font-semibold hover:brightness-110 disabled:opacity-50"
            >
              {creatingOfficer ? "Authorizing..." : "Authorize Account"}
            </button>
          </form>

          <section className="lg:col-span-8 p-6 rounded-2xl bg-surface-container-low shadow-xl overflow-x-auto">
            <h2 className="font-display text-lg font-semibold text-on-surface mb-4">
              Registered Users &amp; Staff Permissions
            </h2>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-outline-variant/25 text-outline uppercase tracking-wider">
                  <th className="py-3 pr-4">User</th>
                  <th className="py-3 pr-4">Role</th>
                  <th className="py-3 pr-4">Department</th>
                  <th className="py-3 pr-4">Activity</th>
                  <th className="py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/15">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-on-surface">
                        {u.name}
                        {u.isPrimarySuperAdmin && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-primary/20 text-primary text-[10px] font-mono">
                            SUPER ADMIN
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-outline">
                        {u.phone} · {u.city}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <select
                        disabled={u.isPrimarySuperAdmin || busyId === u.id}
                        value={u.role}
                        onChange={(e) =>
                          handleUpdateUser(u.id, {
                            role: e.target.value as UserRole,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface disabled:opacity-60"
                      >
                        <option value="citizen">Citizen</option>
                        <option value="officer">Municipal Officer</option>
                        <option value="senior_officer">Senior Officer</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td className="py-3 pr-4 text-on-surface-variant">
                      {u.departmentName || "—"}
                    </td>
                    <td className="py-3 pr-4 font-mono text-on-surface-variant tabular-nums">
                      {u.ticketsReported} filed · {u.ticketsAssigned} assigned
                    </td>
                    <td className="py-3 text-right">
                      {!u.isPrimarySuperAdmin ? (
                        <button
                          type="button"
                          disabled={busyId === u.id}
                          onClick={() =>
                            handleUpdateUser(u.id, {
                              isSuspended: !u.isSuspended,
                            })
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                            u.isSuspended
                              ? "bg-tertiary-container/30 text-tertiary"
                              : "bg-error-container/50 text-error"
                          }`}
                        >
                          {u.isSuspended ? "Restore" : "Suspend"}
                        </button>
                      ) : (
                        <span className="text-[11px] font-mono text-tertiary">
                          Protected
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {!loading && tab === "departments" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateDepartment}
            className="lg:col-span-4 p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4 h-fit"
          >
            <h2 className="font-display text-lg font-semibold text-on-surface">
              Create Municipal Department
            </h2>
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                Department Name
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                placeholder="e.g. Parks & Horticulture Wing"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
              />
            </div>
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                Municipal Jurisdiction / Ward
              </label>
              <input
                type="text"
                required
                value={deptWard}
                onChange={(e) => setDeptWard(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
              />
            </div>
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                SLA Resolution Target (Hours)
              </label>
              <input
                type="number"
                min={1}
                max={168}
                value={deptSla}
                onChange={(e) => setDeptSla(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs font-mono text-on-surface"
              />
            </div>
            <button
              type="submit"
              disabled={creatingDept}
              className="w-full py-2.5 rounded-xl bg-tertiary text-on-tertiary text-xs font-semibold hover:brightness-110 disabled:opacity-50"
            >
              {creatingDept ? "Creating..." : "Create Department"}
            </button>
          </form>

          <section className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4 h-fit">
            {departments.map((d) => (
              <div
                key={d.id}
                className="p-5 rounded-2xl bg-surface-container-low shadow-lg flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-on-surface">
                      {d.name}
                    </h3>
                    <span className="text-xs text-on-surface-variant">{d.ward}</span>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-primary/15 text-primary font-mono text-[11px] font-semibold">
                    {d.slaTargetHours}h SLA
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs text-on-surface-variant pt-2 font-mono">
                  <span>{d.totalTickets} total tickets</span>
                  <span>{d.openTickets} open</span>
                  <span>{d.officersCount} officer(s)</span>
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {!loading && tab === "audit" && (
        <section className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3">
          <h2 className="font-display text-lg font-semibold text-on-surface">
            Administrative Security &amp; Governance Audit Log
          </h2>
          {(overview?.auditLogs || []).length === 0 ? (
            <p className="text-xs text-on-surface-variant py-6">
              No administrative permission changes logged yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {(overview?.auditLogs || []).map((log) => (
                <div
                  key={log.id}
                  className="p-4 rounded-xl bg-surface-container-lowest border-l-2 border-primary flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-primary">
                      {log.action}
                    </span>
                    <span className="font-mono text-[11px] text-outline">
                      {formatIndianDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-on-surface">{log.details}</p>
                  <span className="text-[11px] text-on-surface-variant">
                    Actor: {log.actorName} ({log.actorPhoneMasked})
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </motion.div>
  );
};
