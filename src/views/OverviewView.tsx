import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { LOCAL_ASSETS, STITCH_ASSETS } from "../data/initialData";
import {
  ApiTicket,
  DepartmentScoreItem,
  SessionUser,
  UserRole,
  ViewPath,
} from "../types/civic";
import { ResilientImage } from "../components/ResilientImage";
import {
  formatRelativeTime,
  formatSlaCountdown,
  issueTypeLabel,
  statusDisplayLabel,
} from "../lib/api";

import { DetectedLocation } from "../lib/geo";

interface OverviewViewProps {
  currentUser?: SessionUser | null;
  tickets: ApiTicket[];
  scoreboard: DepartmentScoreItem[];
  onNavigate: (path: ViewPath, ticketId?: string) => void;
  activeWardLabel: string;
  detectedLoc: DetectedLocation | null;
  locating: boolean;
  onDetectLocation: () => void;
}

const DEMO_FLOW_STEPS = [
  {
    step: 1,
    shortTitle: "Citizen Snap",
    shortDesc:
      "Civic vision classifies issue type, severity (1-5), and nearby sensitive sites.",
    metricTag: "Vision Triage",
    footerTag: "Automated Inspection",
    footerIcon: "filter_center_focus",
    stageTag: "STAGE 1 OF 4: CITIZEN SNAP",
    title: "Step 1: Visual Issue Classification",
    desc: "A resident captures a street-level photo and shares their pin. The vision engine evaluates hazard severity (1-5), flags visible schools or clinics, and drafts a formal 4-line municipal complaint.",
    classVal: "Pothole & Base Fracture (Severity 5/5)",
    geoVal: "School crosswalk visible (+15 priority)",
    slaVal: "Routed to Public Works & Roads (12h SLA)",
    imageSrc: STITCH_ASSETS.pipelineRepair,
    imageFallback: LOCAL_ASSETS.potholeBefore,
    hudGeo: "28.6315° N, 77.2167° E",
    hudConf: "CONFIDENCE 99%",
  },
  {
    step: 2,
    shortTitle: "50m Auto-Merge",
    shortDesc:
      "Clusters same-type reports within 50 meters and boosts ticket priority score.",
    metricTag: "50m Radius",
    footerTag: "Spatial Clustering",
    footerIcon: "join_inner",
    stageTag: "STAGE 2 OF 4: 50-METER DEDUPLICATION",
    title: "Step 2: 50-Meter Spatial Auto-Merge",
    desc: "When neighbors report the same issue within 50 meters, Civic Lens AI merges photos and reporter records into a single master work order and increases its priority score automatically.",
    classVal: "5 Neighbor Reports Merged",
    geoVal: "Cluster Radius: 32m around Janpath Marg",
    slaVal: "Priority Score Boosted to 80",
    imageSrc: LOCAL_ASSETS.potholeBefore,
    imageFallback: STITCH_ASSETS.heroPotholeAr,
    hudGeo: "CLUSTER RADIUS: 32M • 5 REPORTS",
    hudConf: "DUPLICATE MERGED",
  },
  {
    step: 3,
    shortTitle: "SLA Routing",
    shortDesc:
      "Assigns department deadlines and escalates overdue work orders L1 -> L2 -> L3.",
    metricTag: "Auto-SLA",
    footerTag: "Tracked Dispatch",
    footerIcon: "local_shipping",
    stageTag: "STAGE 3 OF 4: SLA DEPT ROUTING",
    title: "Step 3: Departmental Routing & Escalation",
    desc: "Each report routes straight to the responsible municipal department with an enforced SLA deadline. Overdue tickets escalate automatically through Levels 1, 2, and 3 to senior officers.",
    classVal: "Public Works & Roads — Officer Rajesh Kumar",
    geoVal: "Escalation Guard: Active",
    slaVal: "SLA Window: 12 Hours",
    imageSrc: STITCH_ASSETS.pipelineRepair,
    imageFallback: LOCAL_ASSETS.roadAfter,
    hudGeo: "ASSIGNED: FIELD UNIT #14",
    hudConf: "SLA TRACKED",
  },
  {
    step: 4,
    shortTitle: "Dual Verification",
    shortDesc:
      "Officer uploads after photo; AI compares before/after, then citizen confirms or reopens.",
    metricTag: "Citizen Sign-Off",
    footerTag: "Verified Closure",
    footerIcon: "fact_check",
    stageTag: "STAGE 4 OF 4: VERIFICATION & SIGN-OFF",
    title: "Step 4: Before/After AI & Citizen Confirmation",
    desc: "Officers upload an after-repair photo and automated comparison checks whether it matches the original site and resolves the defect. Tickets never close on automation alone — the citizen must confirm or reopen.",
    classVal: "Same Place & Repaired: 97% Match",
    geoVal: "Awaiting Citizen Confirmation",
    slaVal: "Reopen Resets SLA Deadline",
    imageSrc: LOCAL_ASSETS.roadAfter,
    imageFallback: STITCH_ASSETS.pipelineRepair,
    hudGeo: "AUDIT SEAL: 0x9F4A...82C1",
    hudConf: "CITIZEN CONSENSUS",
  },
];

const MODULE_CARDS: Array<{
  path: ViewPath;
  title: string;
  badge: string;
  desc: string;
  cta: string;
  icon: string;
  tone: string;
  roles?: UserRole[];
}> = [
  {
    path: "overview-and-landing",
    title: "Overview & Landing",
    badge: "CURRENT",
    desc: "Live impact counters, 4-stage civic workflow preview, and department scoreboard.",
    cta: "Active View",
    icon: "dashboard",
    tone: "text-primary",
  },
  {
    path: "citizen-portal-and-dashboard",
    title: "Citizen Dashboard",
    badge: "CITIZEN",
    desc: "Track personal reports, timeline updates, dispatch alerts, and mobile sign-in.",
    cta: "Open Dashboard",
    icon: "person",
    tone: "text-secondary",
  },
  {
    path: "ai-camera-studio",
    title: "AI Reporting Studio",
    badge: "CAPTURE",
    desc: "Capture or upload photos, pick exact street pin, and receive automated triage.",
    cta: "Start Report",
    icon: "photo_camera",
    tone: "text-tertiary",
  },
  {
    path: "complaint-generator-and-sla-routing",
    title: "Complaint Generator",
    badge: "DISPATCH",
    desc: "Edit formal 4-line complaint, inspect 50m duplicate merge status, and submit.",
    cta: "Draft Complaint",
    icon: "assignment_late",
    tone: "text-primary-fixed",
  },
  {
    path: "live-civic-gis-map",
    title: "Live Civic Map",
    badge: "MAP",
    desc: "Interactive India street map with 50m clusters, status filters, and heat layer toggle.",
    cta: "Open Live Map",
    icon: "map",
    tone: "text-secondary",
  },
  {
    path: "ticket-tracker-and-timeline",
    title: "Complaint Tracking",
    badge: "LEDGER",
    desc: "Per-ticket audit timeline, before/after comparison slider, share link, and reopen.",
    cta: "Track Ticket",
    icon: "timeline",
    tone: "text-primary",
  },
  {
    path: "ai-verification-studio",
    title: "AI Verification",
    badge: "VERIFY",
    desc: "Upload after-repair proof, inspect AI verdict, and confirm or reopen closure.",
    cta: "Verify Repair",
    icon: "flaky",
    tone: "text-tertiary",
  },
  {
    path: "authority-operations-and-escalation",
    title: "Officer Operations",
    badge: "STAFF",
    desc: "Priority-ranked queue, officer assignment, escalation monitor, and ward analytics.",
    cta: "Open Operations",
    icon: "shield",
    tone: "text-error",
    roles: ["officer", "senior_officer", "admin"],
  },
  {
    path: "admin-dashboard",
    title: "Super Admin Console",
    badge: "ADMIN",
    desc: "Authorize officers, manage municipal departments, oversee city complaints, and audit logs.",
    cta: "Open Admin Console",
    icon: "admin_panel_settings",
    tone: "text-primary",
    roles: ["admin"],
  },
];

export const OverviewView: React.FC<OverviewViewProps> = ({
  currentUser,
  tickets,
  scoreboard,
  onNavigate,
  activeWardLabel,
  detectedLoc,
  locating,
  onDetectLocation,
}) => {
  const isStaff = Boolean(
    currentUser &&
      ["officer", "senior_officer", "admin"].includes(currentUser.role)
  );
  const visibleModules = MODULE_CARDS.filter((m) => {
    if (!m.roles) return true;
    return Boolean(currentUser && m.roles.includes(currentUser.role));
  });
  const [currentStep, setCurrentStep] = useState(1);
  const [isSimulating, setIsSimulating] = useState(false);
  const simTimerRef = useRef<number | null>(null);
  const pipelineRef = useRef<HTMLElement>(null);

  const totalReportsMerged = tickets.reduce((acc, t) => acc + t.reportsCount, 0);
  const verifiedTickets = tickets.filter((t) => t.status === "citizen_verified");
  const awaitingVerification = tickets.filter((t) => t.status === "fixed");
  const verifiedPct = tickets.length
    ? ((verifiedTickets.length / tickets.length) * 100).toFixed(1)
    : "0.0";
  const avgConfidence = tickets.length
    ? (
        tickets.reduce((acc, t) => acc + t.confidence, 0) / tickets.length
      ).toFixed(1)
    : "94.0";
  const medianHrs = scoreboard.length
    ? (
        scoreboard.reduce((acc, d) => acc + d.medianHoursToFix, 0) /
        scoreboard.length
      ).toFixed(1)
    : "4.8";

  useEffect(() => {
    return () => {
      if (simTimerRef.current) window.clearInterval(simTimerRef.current);
    };
  }, []);

  const stopSim = () => {
    if (simTimerRef.current) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setIsSimulating(false);
  };

  const toggleSim = () => {
    if (isSimulating) {
      stopSim();
      return;
    }
    setIsSimulating(true);
    let step = currentStep;
    simTimerRef.current = window.setInterval(() => {
      step = (step % 4) + 1;
      setCurrentStep(step);
      if (step === 4) {
        window.setTimeout(() => stopSim(), 2200);
      }
    }, 2200);
  };

  const activeStage = DEMO_FLOW_STEPS[currentStep - 1];
  const heroTicket = tickets.find((t) => t.code === "CL-9481") || tickets[0];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col w-full gap-12"
    >
      {/* Hero Section */}
      <div className="relative w-full">
        <div className="absolute -top-16 left-1/4 w-96 h-96 rounded-full bg-primary/10 blur-[128px] pointer-events-none" />
        <div className="absolute top-32 right-10 w-80 h-80 rounded-full bg-secondary-container/20 blur-[120px] pointer-events-none" />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onDetectLocation}
                className="inline-flex items-center gap-2 px-4 py-1 rounded-full bg-surface-container-high hover:bg-surface-bright w-fit shadow-sm transition-colors"
              >
                <span className="inline-flex h-2 w-2 rounded-full bg-tertiary animate-pulse" />
                <span className="text-[11px] font-semibold text-tertiary uppercase tracking-wider">
                  {locating
                    ? "Detecting Your Location..."
                    : `${activeWardLabel}${detectedLoc ? ` (${detectedLoc.lat.toFixed(3)}, ${detectedLoc.lng.toFixed(3)})` : ""}`}
                </span>
                <span className={`material-symbols-outlined text-xs text-tertiary ${locating ? "animate-spin" : ""}`}>
                  {locating ? "refresh" : "my_location"}
                </span>
              </button>
              {detectedLoc?.gpsBlockedInFrame && (
                <a
                  href={typeof window !== "undefined" ? window.location.href : "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  Open full tab for exact GPS →
                </a>
              )}
            </div>

            <h1 className="font-display text-4xl sm:text-5xl xl:text-[56px] font-bold text-on-surface tracking-[-0.03em] leading-[1.12]">
              Making Every{" "}
              <span className="bg-gradient-to-r from-primary via-primary-fixed to-secondary bg-clip-text text-transparent">
                Civic Voice
              </span>{" "}
              Count.
            </h1>

            <p className="text-base text-on-surface-variant max-w-2xl leading-relaxed">
              Photograph a street hazard and watch it classify, deduplicate within
              50 meters, route to the accountable city department, and stay open
              until citizens verify the physical repair.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={() => onNavigate("ai-camera-studio")}
                className="flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary font-display text-[17px] font-semibold shadow-[0_0_28px_rgba(160,120,255,0.4)] hover:shadow-[0_0_36px_rgba(160,120,255,0.65)] hover:scale-[1.02] transition-all whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-xl">
                  photo_camera
                </span>
                <span>Report an Issue with AI</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate("live-civic-gis-map")}
                className="flex items-center gap-2 px-6 py-3 rounded-xl bg-surface-container-high text-on-surface font-display text-[17px] font-semibold hover:bg-surface-bright transition-all shadow-md whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-xl text-secondary">
                  explore
                </span>
                <span>View Live City Map</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  pipelineRef.current?.scrollIntoView({ behavior: "smooth" })
                }
                className="flex items-center gap-1.5 pl-1 text-on-surface-variant hover:text-primary text-[13px] font-medium transition-colors whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-tertiary text-base">
                  offline_bolt
                </span>
                <span>See 4-Stage Workflow</span>
              </button>
            </div>
          </div>

          {/* Hero Bento Spotlight */}
          <div className="lg:col-span-5 relative">
            <div className="relative rounded-2xl bg-surface-container-low p-4 shadow-xl overflow-hidden">
              <div className="relative w-full h-72 rounded-xl overflow-hidden bg-surface-container-lowest">
                <ResilientImage
                  src={STITCH_ASSETS.heroPotholeAr}
                  fallbackSrc={LOCAL_ASSETS.potholeBefore}
                  alt="City street roadway hazard detection spotlight"
                  className="w-full h-full object-cover"
                  fallbackTitle="Roadway Scan #CL-9481"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-surface-container-lowest via-surface-container-lowest/40 to-transparent" />

                <div className="absolute top-4 left-4 bg-surface-container-lowest/85 backdrop-blur-md px-2.5 py-1 rounded-lg flex items-center gap-1.5 shadow-md">
                  <span className="material-symbols-outlined text-primary text-base">
                    center_focus_strong
                  </span>
                  <span className="text-[11px] text-on-surface font-semibold tracking-wide">
                    TARGET #{heroTicket?.code || "CL-9481"} IDENTIFIED
                  </span>
                </div>

                <div className="absolute top-4 right-4 bg-error-container/90 backdrop-blur-md px-2.5 py-1 rounded-lg flex items-center gap-1.5 shadow-md">
                  <span className="material-symbols-outlined text-error text-base">
                    warning
                  </span>
                  <span className="text-[11px] text-error font-bold tabular-nums">
                    SEVERITY {heroTicket?.severity ?? 5} / 5
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    heroTicket &&
                    onNavigate("ticket-tracker-and-timeline", heroTicket.id)
                  }
                  className="absolute bottom-4 left-4 right-4 bg-surface-container/90 hover:bg-surface-container-high/95 backdrop-blur-xl p-2.5 rounded-xl shadow-lg flex items-center justify-between transition-colors text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-primary/20 flex items-center justify-center text-primary shrink-0">
                      <span className="material-symbols-outlined text-lg">
                        alt_route
                      </span>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] text-on-surface font-semibold truncate">
                        {heroTicket?.title || "Pothole & Base Fracture"}
                      </div>
                      <div className="text-xs text-on-surface-variant truncate">
                        {heroTicket?.address || "Janpath Marg & Outer Circle"} •{" "}
                        {heroTicket?.departmentName || "Public Works & Roads"}
                      </div>
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-tertiary-container/30 text-tertiary text-[11px] font-semibold shrink-0">
                    {statusDisplayLabel(heroTicket?.status || "fixed")}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 mt-2.5 pt-1">
                <div className="p-2 rounded-lg bg-surface-container-high/60 flex flex-col">
                  <span className="text-[11px] text-outline font-medium">
                    Confidence
                  </span>
                  <span className="font-display text-lg text-tertiary font-semibold tabular-nums">
                    {heroTicket?.confidence ?? 99}%
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-surface-container-high/60 flex flex-col">
                  <span className="text-[11px] text-outline font-medium">
                    Merged Reports
                  </span>
                  <span className="font-display text-lg text-secondary font-semibold tabular-nums">
                    {heroTicket?.reportsCount ?? 5} Merged
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-surface-container-high/60 flex flex-col">
                  <span className="text-[11px] text-outline font-medium">
                    Priority Score
                  </span>
                  <span className="font-display text-lg text-primary font-semibold tabular-nums">
                    {heroTicket?.priorityScore ?? 80} pts
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Impact Counters */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="relative p-6 rounded-2xl bg-surface-container-low shadow-lg flex flex-col justify-between overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-on-surface-variant font-medium">
              Civic Reports Clustered
            </span>
            <span className="p-1.5 rounded-lg bg-primary/15 text-primary material-symbols-outlined text-lg">
              campaign
            </span>
          </div>
          <div className="mt-4">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[28px] font-semibold text-on-surface tracking-tight tabular-nums">
                {totalReportsMerged}
              </span>
              <span className="text-[11px] text-tertiary font-semibold tabular-nums">
                into {tickets.length} tickets
              </span>
            </div>
            <div className="w-full bg-surface-container-highest h-1 rounded-full mt-2.5 overflow-hidden">
              <div className="bg-primary h-full w-[78%] rounded-full" />
            </div>
          </div>
          <div className="text-xs text-on-surface-variant mt-2">
            50-meter spatial deduplication active
          </div>
        </div>

        <div className="relative p-6 rounded-2xl bg-surface-container-low shadow-lg flex flex-col justify-between overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-on-surface-variant font-medium">
              Mean Triage Confidence
            </span>
            <span className="p-1.5 rounded-lg bg-tertiary/15 text-tertiary material-symbols-outlined text-lg">
              auto_awesome
            </span>
          </div>
          <div className="mt-4">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[28px] font-semibold text-on-surface tracking-tight tabular-nums">
                {avgConfidence}%
              </span>
              <span className="text-[11px] text-tertiary font-semibold">
                Automated vision
              </span>
            </div>
            <div className="w-full bg-surface-container-highest h-1 rounded-full mt-2.5 overflow-hidden">
              <div className="bg-tertiary h-full w-[94%] rounded-full" />
            </div>
          </div>
          <div className="text-xs text-on-surface-variant mt-2">
            Retake requested automatically below 50%
          </div>
        </div>

        <div className="relative p-6 rounded-2xl bg-surface-container-low shadow-lg flex flex-col justify-between overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-on-surface-variant font-medium">
              Median Confirmed Fix
            </span>
            <span className="p-1.5 rounded-lg bg-secondary/15 text-secondary material-symbols-outlined text-lg">
              timer
            </span>
          </div>
          <div className="mt-4">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[28px] font-semibold text-on-surface tracking-tight tabular-nums">
                {medianHrs} hrs
              </span>
              <span className="text-[11px] text-tertiary font-semibold tabular-nums">
                {awaitingVerification.length} awaiting sign-off
              </span>
            </div>
            <div className="w-full bg-surface-container-highest h-1 rounded-full mt-2.5 overflow-hidden">
              <div className="bg-secondary h-full w-[64%] rounded-full" />
            </div>
          </div>
          <div className="text-xs text-on-surface-variant mt-2">
            Measured from report to citizen confirmation
          </div>
        </div>

        <div className="relative p-6 rounded-2xl bg-surface-container-low shadow-lg flex flex-col justify-between overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-on-surface-variant font-medium">
              Citizen-Verified Repairs
            </span>
            <span className="p-1.5 rounded-lg bg-primary-container/30 text-primary-fixed material-symbols-outlined text-lg">
              verified
            </span>
          </div>
          <div className="mt-4">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[28px] font-semibold text-on-surface tracking-tight tabular-nums">
                {verifiedTickets.length}
              </span>
              <span className="text-[11px] text-primary font-semibold tabular-nums">
                {verifiedPct}% verified
              </span>
            </div>
            <div className="w-full bg-surface-container-highest h-1 rounded-full mt-2.5 overflow-hidden">
              <div className="bg-gradient-to-r from-primary to-secondary h-full w-[82%] rounded-full" />
            </div>
          </div>
          <div className="text-xs text-on-surface-variant mt-2">
            Never auto-closed without resident confirmation
          </div>
        </div>
      </section>

      {/* How It Works / 4-Stage Demo Flow */}
      <section
        ref={pipelineRef}
        className="relative p-6 sm:p-8 rounded-2xl bg-surface-container-low shadow-xl"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-1.5 text-primary text-[11px] font-semibold uppercase tracking-wider">
              <span className="material-symbols-outlined text-sm">hub</span>
              <span>How Civic Lens AI Works</span>
            </div>
            <h2 className="font-display text-2xl sm:text-[32px] font-semibold text-on-surface tracking-tight mt-1">
              The 4-Stage Civic Accountability Loop
            </h2>
            <p className="text-sm text-on-surface-variant max-w-xl mt-1">
              Explore each phase from initial street snapshot to 50-meter merge,
              accountable SLA routing, and citizen-confirmed closure.
            </p>
          </div>

          <div className="flex items-center gap-1.5 bg-surface-container-high p-1 rounded-xl w-fit shrink-0">
            <button
              type="button"
              onClick={toggleSim}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary-container text-on-primary-container text-[13px] font-semibold hover:brightness-110 transition-all whitespace-nowrap"
            >
              <span
                className={`material-symbols-outlined text-base ${
                  isSimulating ? "animate-spin" : ""
                }`}
              >
                {isSimulating ? "refresh" : "play_arrow"}
              </span>
              <span>{isSimulating ? "Simulating..." : "Play Live Workflow"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                stopSim();
                setCurrentStep(1);
              }}
              aria-label="Reset Workflow"
              className="p-2 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest transition-all"
            >
              <span className="material-symbols-outlined text-base">
                restart_alt
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {DEMO_FLOW_STEPS.map((st) => {
            const isSelected = currentStep === st.step;
            return (
              <button
                key={st.step}
                type="button"
                onClick={() => {
                  stopSim();
                  setCurrentStep(st.step);
                }}
                className={`text-left p-4 rounded-xl transition-all ${
                  isSelected
                    ? "bg-surface-container-high/95 shadow-[0_0_20px_rgba(160,120,255,0.2)] ring-1 ring-primary/40"
                    : "bg-surface-container/60 hover:bg-surface-container-high/80"
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center font-display text-base font-bold ${
                      isSelected
                        ? "bg-primary/20 text-primary"
                        : "bg-surface-container-highest text-on-surface-variant"
                    }`}
                  >
                    {st.step}
                  </div>
                  <span className="text-xs px-2 py-0.5 rounded bg-surface-container-lowest/80 text-on-surface-variant font-mono">
                    {st.metricTag}
                  </span>
                </div>
                <h3 className="font-display text-lg font-semibold text-on-surface mb-1">
                  {st.shortTitle}
                </h3>
                <p className="text-xs text-on-surface-variant leading-relaxed">
                  {st.shortDesc}
                </p>
                <div className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <span className="material-symbols-outlined text-sm">
                    {st.footerIcon}
                  </span>
                  <span>{st.footerTag}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-6 p-6 rounded-xl bg-surface-container-lowest grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-6 flex flex-col gap-3">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-primary/20 text-primary text-[11px] font-semibold w-fit">
              <span className="material-symbols-outlined text-xs">analytics</span>
              <span>{activeStage.stageTag}</span>
            </div>
            <h4 className="font-display text-2xl font-bold text-on-surface">
              {activeStage.title}
            </h4>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              {activeStage.desc}
            </p>
            <div className="p-3 rounded-lg bg-surface-container-high/60 space-y-2 mt-1 font-mono text-xs text-on-surface-variant">
              <div className="flex justify-between gap-4">
                <span>Classification:</span>
                <span className="text-primary font-semibold text-right">
                  {activeStage.classVal}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span>Context Signal:</span>
                <span className="text-on-surface text-right">
                  {activeStage.geoVal}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span>Operational Action:</span>
                <span className="text-secondary font-semibold text-right">
                  {activeStage.slaVal}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 relative rounded-xl overflow-hidden bg-surface-container h-64">
            <ResilientImage
              key={activeStage.step}
              src={activeStage.imageSrc}
              fallbackSrc={activeStage.imageFallback}
              alt={activeStage.title}
              className="w-full h-full object-cover"
              fallbackTitle={activeStage.title}
            />
            <div className="absolute inset-0 bg-surface-container-lowest/35" />
            <div className="absolute inset-4 rounded border-dashed border-2 border-primary/60 pointer-events-none flex flex-col justify-between p-3">
              <div className="flex justify-between gap-2 flex-wrap">
                <span className="px-2 py-0.5 bg-primary-container text-on-primary-container text-[10px] font-bold rounded font-mono">
                  {activeStage.hudGeo}
                </span>
                <span className="px-2 py-0.5 bg-surface-container-lowest text-tertiary text-[10px] font-mono rounded">
                  {activeStage.hudConf}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Priority Feed & Public Department Scoreboard */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] text-secondary uppercase tracking-wider font-semibold">
                Priority-Ranked Queue (Includes Sample Indian Ward Records)
              </span>
              <h2 className="font-display text-2xl font-semibold text-on-surface tracking-tight">
                Live Issue Feed
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onNavigate("ticket-tracker-and-timeline")}
              className="text-[13px] font-medium text-primary hover:text-primary-fixed flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <span>View All {tickets.length}</span>
              <span className="material-symbols-outlined text-sm">
                arrow_forward
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-3">
            {tickets.slice(0, 5).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onNavigate("ticket-tracker-and-timeline", t.id)}
                className="w-full text-left p-4 rounded-xl bg-surface-container-low hover:bg-surface-container transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-md"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-surface-container-high shrink-0 flex items-center justify-center text-primary">
                    <span className="material-symbols-outlined text-2xl">
                      {t.issueType === "drain" || t.issueType === "water_leak"
                        ? "water_damage"
                        : t.issueType === "streetlight"
                        ? "electric_bolt"
                        : t.issueType === "garbage"
                        ? "delete_sweep"
                        : "alt_route"}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-display text-[17px] font-semibold text-on-surface">
                        {t.title}
                      </span>
                      <span className="font-mono text-xs text-outline tabular-nums">
                        {t.code}
                      </span>
                      <span className="text-xs text-secondary font-mono font-semibold tabular-nums">
                        P{t.priorityScore}
                      </span>
                    </div>
                    <div className="text-xs text-on-surface-variant mt-0.5">
                      {t.address} • {issueTypeLabel(t.issueType)} •{" "}
                      {t.reportsCount} report{t.reportsCount > 1 ? "s" : ""}
                    </div>
                  </div>
                </div>

                <div className="flex sm:flex-col items-end justify-between w-full sm:w-auto gap-1.5 shrink-0">
                  <span className="text-[11px] text-on-surface-variant font-mono tabular-nums">
                    {formatRelativeTime(t.createdAt)}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap ${
                      t.isOverdue || t.escalationLevel >= 2
                        ? "bg-error-container/50 text-error"
                        : t.status === "citizen_verified"
                        ? "bg-tertiary-container/30 text-tertiary"
                        : "bg-surface-container-high text-primary"
                    }`}
                  >
                    {formatSlaCountdown(t.deadlineAt, t.status)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Public Department Scoreboard */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] text-tertiary uppercase tracking-wider font-semibold">
                Verified Accountability Index
              </span>
              <h2 className="font-display text-2xl font-semibold text-on-surface tracking-tight">
                Public Department Scoreboard
              </h2>
            </div>
            {isStaff && (
              <button
                type="button"
                onClick={() => onNavigate("authority-operations-and-escalation")}
                className="text-[13px] font-medium text-on-surface-variant hover:text-on-surface transition-colors"
              >
                Analytics
              </button>
            )}
          </div>

          <div className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            {scoreboard.map((dept) => (
              <div
                key={dept.departmentId}
                className="flex items-center justify-between p-3.5 rounded-xl bg-surface-container-high/60"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm shrink-0 tabular-nums ${
                      dept.rank === 1
                        ? "bg-tertiary/20 text-tertiary"
                        : dept.rank === 2
                        ? "bg-primary/20 text-primary"
                        : "bg-secondary/20 text-secondary"
                    }`}
                  >
                    #{dept.rank}
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-[15px] font-semibold text-on-surface truncate">
                      {dept.departmentName}
                    </div>
                    <div className="text-xs text-on-surface-variant tabular-nums">
                      {dept.verifiedFixRate}% verified · {dept.medianHoursToFix}h
                      median · {dept.overdueCount} overdue · {dept.reopenRate}%
                      reopened
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0 pl-2">
                  <span className="font-display text-lg font-bold text-tertiary tabular-nums">
                    {dept.compositeScore.toFixed(1)}
                  </span>
                  <span className="block text-[11px] text-outline">Score</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 8-View Suite Hub */}
      <section className="p-6 sm:p-8 rounded-2xl bg-surface-container-low shadow-xl">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 mb-6">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
              Complete Platform Navigation
            </span>
            <h2 className="font-display text-2xl sm:text-[32px] font-semibold text-on-surface tracking-tight mt-1">
              Civic Lens Workspaces
            </h2>
          </div>
          <span className="text-[11px] text-outline font-medium">
            {visibleModules.length} Connected Workspaces
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {visibleModules.map((mod) => (
            <button
              key={mod.path}
              type="button"
              onClick={() => onNavigate(mod.path)}
              className="group text-left p-4 rounded-xl bg-surface-container-high/45 hover:bg-surface-container-high transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span
                    className={`material-symbols-outlined text-2xl ${mod.tone}`}
                  >
                    {mod.icon}
                  </span>
                  <span className="text-[10px] font-mono font-bold text-outline">
                    {mod.badge}
                  </span>
                </div>
                <h3 className="font-display text-[17px] font-semibold text-on-surface group-hover:text-primary transition-colors">
                  {mod.title}
                </h3>
                <p className="text-xs text-on-surface-variant mt-1 leading-relaxed">
                  {mod.desc}
                </p>
              </div>
              <div className="flex items-center gap-1 text-[11px] font-semibold text-primary mt-4">
                <span>{mod.cta}</span>
                <span className="material-symbols-outlined text-sm">
                  arrow_forward
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>
    </motion.div>
  );
};
