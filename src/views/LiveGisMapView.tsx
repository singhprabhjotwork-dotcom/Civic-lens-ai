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
  detectCurrentLocation,
  DetectedLocation,
  INDIAN_HUB_CITIES,
  searchIndiaLocations,
  SearchGeoResult,
} from "../lib/geo";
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
  activeWardLabel: string;
  userLocation?: { lat: number; lng: number; accuracyMeters?: number | null } | null;
  detectedLoc?: DetectedLocation | null;
  onLocationResolved?: (loc: DetectedLocation) => void;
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
  activeWardLabel,
  userLocation: externalUserLocation = null,
  detectedLoc = null,
  onLocationResolved,
}) => {
  const [typeFilter, setTypeFilter] = useState<"all" | IssueType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | TicketLifecycleStatus>("all");
  const [deptFilter, setDeptFilter] = useState("all");
  const [severityMin, setSeverityMin] = useState(1);
  const [showClusters, setShowClusters] = useState(true);
  const [showHeatLayer, setShowHeatLayer] = useState(false);
  const [localUserLocation, setLocalUserLocation] = useState<{
    lat: number;
    lng: number;
    accuracyMeters?: number | null;
  } | null>(externalUserLocation);
  const [locating, setLocating] = useState(false);
  const [locMsg, setLocMsg] = useState<string | null>(
    detectedLoc?.statusMessage || null
  );
  const [gpsBlocked, setGpsBlocked] = useState<boolean>(
    Boolean(detectedLoc?.gpsBlockedInFrame)
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchGeoResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [centerSeq, setCenterSeq] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);

  const effectiveUserLocation = localUserLocation || externalUserLocation;
  const effectiveLocMsg = locMsg || detectedLoc?.statusMessage || null;
  const effectiveGpsBlocked = gpsBlocked || Boolean(detectedLoc?.gpsBlockedInFrame);

  const handleCenterMyLocation = async () => {
    setLocating(true);
    setLocMsg("Detecting your current location (GPS & network fallback)...");
    try {
      const loc = await detectCurrentLocation();
      setLocalUserLocation({
        lat: loc.lat,
        lng: loc.lng,
        accuracyMeters: loc.accuracyMeters,
      });
      setLocMsg(loc.statusMessage);
      setGpsBlocked(Boolean(loc.gpsBlockedInFrame));
      onLocationResolved?.(loc);
    } finally {
      setLocating(false);
    }
  };

  const handleIndiaSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim().length < 2) return;
    setSearching(true);
    try {
      const res = await searchIndiaLocations(searchQuery);
      setSearchResults(res);
      if (res.length === 0) {
        setLocMsg("No Indian locality matched that search. Try a city, street, or 6-digit PIN code.");
      }
    } finally {
      setSearching(false);
    }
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
            {activeWardLabel} • 50-Meter Civic Clusters &amp; India Map
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            Live Civic Map
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            Inspect active clusters color-coded by status and urgency, search any
            Indian city or PIN code, switch street or satellite views, and detect your live location.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            disabled={locating}
            onClick={handleCenterMyLocation}
            className="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-tertiary text-xs font-semibold disabled:opacity-60 transition-all flex items-center gap-1.5 whitespace-nowrap"
          >
            <span className={`material-symbols-outlined text-base ${locating ? "animate-spin" : ""}`}>
              {locating ? "refresh" : "my_location"}
            </span>
            <span>{locating ? "Detecting..." : "Detect My Location"}</span>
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
          {/* India Search & City Jump Strip */}
          <div className="flex flex-col gap-2">
            <form onSubmit={handleIndiaSearch} className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any Indian city, ward, road, or 6-digit PIN code..."
                className="flex-1 px-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={searching}
                className="px-3.5 py-2 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold whitespace-nowrap"
              >
                {searching ? "Searching..." : "Go"}
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/30 divide-y divide-outline-variant/20 max-h-40 overflow-y-auto">
                {searchResults.map((r, i) => (
                  <button
                    key={`${r.lat}-${r.lng}-${i}`}
                    type="button"
                    onClick={() => {
                      setCenterSeq((prev) => ({
                        lat: r.lat,
                        lng: r.lng,
                        zoom: 15,
                        seq: (prev?.seq || 0) + 1,
                      }));
                      setLocMsg(`Centered map on ${r.wardLabel}`);
                      setSearchResults([]);
                    }}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-surface-container-high transition-colors flex items-center justify-between gap-2"
                  >
                    <span className="text-on-surface truncate">{r.label}</span>
                    <span className="text-[11px] font-mono text-tertiary shrink-0">
                      {r.postcode || r.city}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setCenterSeq((prev) => ({
                    lat: 22.5937,
                    lng: 78.9629,
                    zoom: 5,
                    seq: (prev?.seq || 0) + 1,
                  }));
                  setLocMsg("Viewing Pan-India Civic Map");
                }}
                className="px-2.5 py-1 rounded-lg bg-surface-container-high hover:bg-surface-bright text-[11px] font-semibold text-primary transition-colors"
              >
                All India
              </button>
              {INDIAN_HUB_CITIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setCenterSeq((prev) => ({
                      lat: c.lat,
                      lng: c.lng,
                      zoom: 14,
                      seq: (prev?.seq || 0) + 1,
                    }));
                    setLocMsg(`Centered on ${c.wardLabel}`);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-surface-container hover:bg-surface-container-high text-[11px] text-on-surface-variant transition-colors"
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-on-surface-variant tabular-nums">
              Showing {filteredTickets.length} of {tickets.length} active civic reports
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

          {effectiveLocMsg && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-tertiary">
              <span>{effectiveLocMsg}</span>
              {effectiveGpsBlocked && (
                <a
                  href={typeof window !== "undefined" ? window.location.href : "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-sans text-primary font-semibold hover:underline whitespace-nowrap"
                >
                  Open Full Tab for Exact GPS ↗
                </a>
              )}
            </div>
          )}

          <LeafletMap
            tickets={filteredTickets}
            selectedTicketId={activeTicket?.id || null}
            onSelectTicket={onSelectTicket}
            showClusters={showClusters}
            showHeatLayer={showHeatLayer}
            userLocation={effectiveUserLocation}
            centerOn={centerSeq}
            onDetectedLocation={(loc) => {
              setLocalUserLocation({
                lat: loc.lat,
                lng: loc.lng,
                accuracyMeters: loc.accuracyMeters,
              });
              setLocMsg(loc.statusMessage);
              setGpsBlocked(Boolean(loc.gpsBlockedInFrame));
              onLocationResolved?.(loc);
            }}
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
