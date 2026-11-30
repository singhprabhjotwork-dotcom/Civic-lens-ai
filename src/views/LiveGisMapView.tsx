import React, { useMemo, useState } from "react";
import { motion } from "motion/react";
import { LeafletMap } from "../components/LeafletMap";
import { ResilientImage } from "../components/ResilientImage";
import { LOCAL_ASSETS } from "../data/initialData";
import {
  formatRelativeTime,
  formatSlaCountdown,
  issueTypeLabel,
  statusDisplayLabel,
} from "../lib/api";
import {
  ApiTicket,
  IssueType,
  TicketLifecycleStatus,
  ViewPath,
} from "../types/civic";

interface LiveGisMapViewProps {
  tickets: ApiTicket[];
  selectedTicketId: string | null;
  onSelectTicket: (id: string) => void;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
}

const DEPARTMENTS = [
  { id: "all", label: "All Departments" },
  { id: "dept-roads", label: "Public Works & Roads" },
  { id: "dept-sanitation", label: "Sanitation & Solid Waste" },
  { id: "dept-electrical", label: "Street Lighting & Electrical" },
  { id: "dept-water", label: "Water & Drainage Authority" },
];

const ISSUE_TYPES: Array<{ id: "all" | IssueType; label: string }> = [
  { id: "all", label: "All Categories" },
  { id: "pothole", label: "Pothole & Roadway" },
  { id: "drain", label: "Stormwater & Drain" },
  { id: "water_leak", label: "Water Main Leak" },
  { id: "streetlight", label: "Streetlight & Electrical" },
  { id: "garbage", label: "Sanitation & Dumping" },
  { id: "other", label: "Other" },
];

const STATUS_FILTERS: Array<{ id: "all" | TicketLifecycleStatus; label: string }> = [
  { id: "all", label: "All Statuses" },
  { id: "submitted", label: "Submitted" },
  { id: "assigned", label: "Assigned" },
  { id: "in_progress", label: "In Progress" },
  { id: "fixed", label: "Awaiting Citizen" },
  { id: "citizen_verified", label: "Citizen Verified" },
  { id: "reopened", label: "Reopened" },
];

export const LiveGisMapView: React.FC<LiveGisMapViewProps> = ({
  tickets,
  selectedTicketId,
  onSelectTicket,
  onNavigate,
}) => {
  const [typeFilter, setTypeFilter] = useState<"all" | IssueType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | TicketLifecycleStatus>("all");
  const [deptFilter, setDeptFilter] = useState("all");
  const [severityMin, setSeverityMin] = useState(1);
  const [showClusters, setShowClusters] = useState(true);
  const [showHeatLayer, setShowHeatLayer] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locMsg, setLocMsg] = useState<string | null>(null);

  const handleCenterMyLocation = () => {
    if (!navigator.geolocation) {
      setLocMsg("Browser geolocation is unavailable.");
      return;
    }
    setLocMsg("Locating...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setUserLocation({ lat, lng });
        setLocMsg(`Centered on ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      },
      (err) => {
        setLocMsg(
          err.code === err.PERMISSION_DENIED
            ? "Location permission denied. Enable browser location access or click Ward 7 pins."
            : "Could not acquire GPS fix."
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  };

  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      if (typeFilter !== "all" && t.issueType !== typeFilter) return false;
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (deptFilter !== "all" && t.departmentId !== deptFilter) return false;
      if (t.severity < severityMin) return false;
      return true;
    });
  }, [tickets, typeFilter, statusFilter, deptFilter, severityMin]);

  const activeTicket =
    filteredTickets.find((t) => t.id === selectedTicketId) ||
    filteredTickets[0] ||
    tickets[0] ||
    null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
            Ward 7 Spatial Operations &amp; 50-Meter Clusters
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            Live Civic Map
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            Inspect active clusters color-coded by status and urgency, filter by
            department or severity, and toggle density heat zones.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleCenterMyLocation}
            className="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-tertiary text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-base">my_location</span>
            <span>My Location</span>
          </button>

          <button
            type="button"
            onClick={() => setShowClusters((v) => !v)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap ${
              showClusters
                ? "bg-primary-container text-on-primary-container"
                : "bg-surface-container-high text-on-surface-variant"
            }`}
          >
            <span className="material-symbols-outlined text-base">radar</span>
            <span>50m Radius Rings</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHeatLayer((v) => !v)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap ${
              showHeatLayer
                ? "bg-secondary-container text-on-secondary-container"
                : "bg-surface-container-high text-on-surface-variant"
            }`}
          >
            <span className="material-symbols-outlined text-base">local_fire_department</span>
            <span>Heat Density Layer</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="p-4 rounded-2xl bg-surface-container-low shadow-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-outline mb-1">
            Issue Type
          </label>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as "all" | IssueType)}
            className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
          >
            {ISSUE_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-outline mb-1">
            Lifecycle Status
          </label>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "all" | TicketLifecycleStatus)
            }
            className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
          >
            {STATUS_FILTERS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-outline mb-1">
            Department
          </label>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
          >
            {DEPARTMENTS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wider text-outline mb-1">
            <span>Min Severity</span>
            <span className="font-mono text-secondary tabular-nums">
              {severityMin}+ / 5
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={5}
            step={1}
            value={severityMin}
            onChange={(e) => setSeverityMin(Number(e.target.value))}
            className="w-full accent-[#a078ff] mt-2"
          />
        </div>
      </div>

      {/* Main Map + Ticket Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 p-4 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-on-surface-variant tabular-nums">
              Showing {filteredTickets.length} of {tickets.length} Ward 7 tickets
            </span>
            <div className="flex items-center gap-3 flex-wrap text-[11px]">
              <span className="flex items-center gap-1 text-error">
                <span className="w-2.5 h-2.5 rounded-full bg-error" />
                Overdue / Escalated
              </span>
              <span className="flex items-center gap-1 text-secondary">
                <span className="w-2.5 h-2.5 rounded-full bg-secondary" />
                Multi-Report Cluster
              </span>
              <span className="flex items-center gap-1 text-primary">
                <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                Active / Verify Ready
              </span>
              <span className="flex items-center gap-1 text-tertiary">
                <span className="w-2.5 h-2.5 rounded-full bg-tertiary" />
                Citizen Verified
              </span>
            </div>
          </div>

          {locMsg && (
            <div className="text-xs font-mono text-tertiary">{locMsg}</div>
          )}

          <LeafletMap
            tickets={filteredTickets}
            selectedTicketId={activeTicket?.id || null}
            onSelectTicket={onSelectTicket}
            showClusters={showClusters}
            showHeatLayer={showHeatLayer}
            userLocation={userLocation}
            heightClass="h-[520px]"
          />
        </div>

        {/* Right Ticket Drawer */}
        <aside className="lg:col-span-4 p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
          {activeTicket ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold text-primary">
                  {activeTicket.code}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                    activeTicket.isOverdue || activeTicket.escalationLevel >= 2
                      ? "bg-error-container/50 text-error"
                      : activeTicket.status === "citizen_verified"
                      ? "bg-tertiary-container/30 text-tertiary"
                      : "bg-primary/20 text-primary"
                  }`}
                >
                  {statusDisplayLabel(activeTicket.status)}
                </span>
              </div>

              <div className="w-full h-44 rounded-xl overflow-hidden bg-surface-container-lowest">
                <ResilientImage
                  src={activeTicket.beforePhotoUrl}
                  fallbackSrc={LOCAL_ASSETS.potholeBefore}
                  alt={activeTicket.title}
                  className="w-full h-full object-cover"
                />
              </div>

              <div>
                <h2 className="font-display text-xl font-bold text-on-surface">
                  {activeTicket.title}
                </h2>
                <p className="text-xs text-on-surface-variant mt-1">
                  {activeTicket.address} • {issueTypeLabel(activeTicket.issueType)}
                </p>
                <p className="text-xs text-on-surface-variant mt-2 leading-relaxed">
                  {activeTicket.shortDescription}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-surface-container-lowest space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-outline">Priority Score</span>
                  <span className="font-mono font-bold text-secondary tabular-nums">
                    {activeTicket.priorityScore} pts
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-outline">Merged Reports</span>
                  <span className="font-mono font-semibold text-on-surface tabular-nums">
                    {activeTicket.reportsCount} citizen(s)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-outline">Department</span>
                  <span className="font-semibold text-primary text-right">
                    {activeTicket.departmentName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-outline">Deadline Window</span>
                  <span className="font-mono text-tertiary tabular-nums">
                    {formatSlaCountdown(activeTicket.deadlineAt, activeTicket.status)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-outline">Escalation Level</span>
                  <span className="font-mono text-on-surface tabular-nums">
                    Level {activeTicket.escalationLevel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-outline">Reported</span>
                  <span className="font-mono text-outline tabular-nums">
                    {formatRelativeTime(activeTicket.createdAt)}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onNavigate("ticket-tracker-and-timeline", activeTicket.id)
                  }
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary text-xs font-semibold hover:brightness-110 transition-all"
                >
                  Open Complaint Timeline
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate("ai-verification-studio", activeTicket.id)
                  }
                  className="w-full py-2.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-semibold transition-colors"
                >
                  Open AI Verification Studio
                </button>
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-on-surface-variant">
              No tickets match the current map filters.
            </div>
          )}
        </aside>
      </div>
    </motion.div>
  );
};
