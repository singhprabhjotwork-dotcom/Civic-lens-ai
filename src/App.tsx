import { useCallback, useEffect, useState } from "react";
import { Header } from "./components/Header";
import { Sidebar } from "./components/Sidebar";
import { OtpLoginModal } from "./components/OtpLoginModal";
import { OfflineIndicator } from "./components/PWAInstall";
import { apiJson } from "./lib/api";
import { detectCurrentLocation, DetectedLocation } from "./lib/geo";
import {
  AnalyticsPayload,
  ApiNotification,
  ApiTicket,
  DepartmentScoreItem,
  SessionUser,
  TicketLifecycleStatus,
  ViewPath,
  VisionDraftPayload,
} from "./types/civic";
import { OverviewView } from "./views/OverviewView";
import { CitizenPortalView } from "./views/CitizenPortalView";
import { AiCameraStudioView } from "./views/AiCameraStudioView";
import { ComplaintGeneratorView } from "./views/ComplaintGeneratorView";
import { LiveGisMapView } from "./views/LiveGisMapView";
import { TicketTrackerView } from "./views/TicketTrackerView";
import { AiVerificationStudioView } from "./views/AiVerificationStudioView";
import { AuthorityOpsView } from "./views/AuthorityOpsView";

export default function App() {
  const [activePath, setActivePath] = useState<ViewPath>("overview-and-landing");
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [tickets, setTickets] = useState<ApiTicket[]>([]);
  const [scoreboard, setScoreboard] = useState<DepartmentScoreItem[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [notifications, setNotifications] = useState<ApiNotification[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [prefillDraft, setPrefillDraft] = useState<VisionDraftPayload | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeWardLabel, setActiveWardLabel] = useState("Ward 7 - Central Delhi");
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
    accuracyMeters?: number | null;
  } | null>(null);
  const [locating, setLocating] = useState(false);

  const applyDetectedLocation = useCallback((loc: DetectedLocation) => {
    if (loc.source === "gps" || loc.countryCode === "IN") {
      setUserLocation({
        lat: loc.lat,
        lng: loc.lng,
        accuracyMeters: loc.accuracyMeters,
      });
      if (loc.wardLabel) {
        setActiveWardLabel(loc.wardLabel);
      }
    }
  }, []);

  const handleDetectLocation = useCallback(async () => {
    setLocating(true);
    try {
      const loc = await detectCurrentLocation();
      setUserLocation({
        lat: loc.lat,
        lng: loc.lng,
        accuracyMeters: loc.accuracyMeters,
      });
      if (loc.countryCode === "IN" || loc.source === "gps") {
        setActiveWardLabel(loc.wardLabel || "India Civic Network");
      } else {
        setActiveWardLabel(`${loc.city} (${loc.countryCode}) • India View`);
      }
    } finally {
      setLocating(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [meRes, tktRes, sbRes, anRes, notifRes] = await Promise.all([
        apiJson<{ user: SessionUser | null }>("/api/auth/me"),
        apiJson<{ items: ApiTicket[] }>("/api/tickets?limit=100"),
        apiJson<{ departments: DepartmentScoreItem[] }>("/api/scoreboard"),
        apiJson<AnalyticsPayload>("/api/analytics"),
        apiJson<{ items: ApiNotification[] }>("/api/notifications"),
      ]);
      setCurrentUser(meRes.user);
      setTickets(tktRes.items);
      setScoreboard(sbRes.departments);
      setAnalytics(anRes);
      setNotifications(notifRes.items);
      setLoadError(null);
      setSelectedTicketId((prev) => prev || tktRes.items[0]?.id || null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load Civic Lens data."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedTicket = params.get("ticket");
    if (sharedTicket) {
      setSelectedTicketId(sharedTicket);
      setActivePath("ticket-tracker-and-timeline");
    }
    refreshAll();
    detectCurrentLocation().then(applyDetectedLocation).catch(() => {});
  }, [refreshAll, applyDetectedLocation]);

  const handleNavigate = (path: ViewPath, ticketId?: string) => {
    setActivePath(path);
    if (ticketId) {
      setSelectedTicketId(ticketId);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleLogout = async () => {
    await apiJson("/api/auth/logout", { method: "POST" });
    setCurrentUser(null);
    await refreshAll();
  };

  const handleMarkAllRead = async () => {
    await apiJson("/api/notifications/read-all", { method: "POST" });
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const handleMarkRead = async (id: string) => {
    await apiJson(`/api/notifications/${encodeURIComponent(id)}/read`, {
      method: "PATCH",
    });
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
  };

  const handleVerifyDecision = async (
    ticketId: string,
    decision: "confirm" | "reopen",
    note?: string
  ) => {
    await apiJson(`/api/tickets/${encodeURIComponent(ticketId)}/verify`, {
      method: "POST",
      body: JSON.stringify({ decision, note }),
    });
    await refreshAll();
  };

  const handleUploadAfterPhoto = async (
    ticketId: string,
    payload: { photoBase64?: string; mimeType?: string; sampleImagePath?: string }
  ) => {
    await apiJson(`/api/tickets/${encodeURIComponent(ticketId)}/after-photo`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await refreshAll();
  };

  const handleAssignOfficer = async (ticketId: string, officerId: string) => {
    await apiJson(`/api/tickets/${encodeURIComponent(ticketId)}/assign`, {
      method: "PATCH",
      body: JSON.stringify({ officerId }),
    });
    await refreshAll();
  };

  const handleChangeStatus = async (
    ticketId: string,
    status: TicketLifecycleStatus
  ) => {
    await apiJson(`/api/tickets/${encodeURIComponent(ticketId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    await refreshAll();
  };

  const handleRunEscalation = async () => {
    const res = await apiJson<{
      escalatedCount: number;
      escalatedCodes: string[];
    }>("/api/tickets/escalate-run", { method: "POST" });
    await refreshAll();
    return res;
  };

  const verifiedRate = tickets.length
    ? `${(
        (tickets.filter((t) => t.status === "citizen_verified").length /
          tickets.length) *
        100
      ).toFixed(1)}%`
    : "0.0%";

  return (
    <div className="min-h-screen bg-background text-on-surface">
      <Header
        currentUser={currentUser}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        onNavigate={handleNavigate}
        notifications={notifications}
        onMarkAllRead={handleMarkAllRead}
        onMarkRead={handleMarkRead}
        mobileMenuOpen={mobileMenuOpen}
        onToggleMobileMenu={() => setMobileMenuOpen((v) => !v)}
        activeWardLabel={activeWardLabel}
        locating={locating}
        onDetectLocation={handleDetectLocation}
      />

      <Sidebar
        activePath={activePath}
        onNavigate={(path) => handleNavigate(path)}
        verifiedRate={verifiedRate}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="lg:pl-72">
        <main className="w-full pt-16 min-h-screen bg-background relative">
          <div className="w-full px-4 sm:px-8 py-8">
            {loadError && (
              <div className="mb-6 p-4 rounded-xl bg-error-container/30 border border-error/40 flex items-center justify-between gap-4 text-xs text-error">
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={refreshAll}
                  className="px-3 py-1.5 rounded-lg bg-surface-container-high text-on-surface font-semibold"
                >
                  Retry
                </button>
              </div>
            )}

            {loading ? (
              <div className="space-y-4">
                <div className="h-44 rounded-2xl bg-surface-container-low animate-pulse" />
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="h-28 rounded-2xl bg-surface-container-low animate-pulse" />
                  <div className="h-28 rounded-2xl bg-surface-container-low animate-pulse" />
                  <div className="h-28 rounded-2xl bg-surface-container-low animate-pulse" />
                  <div className="h-28 rounded-2xl bg-surface-container-low animate-pulse" />
                </div>
              </div>
            ) : (
              <>
                {activePath === "overview-and-landing" && (
                  <OverviewView
                    tickets={tickets}
                    scoreboard={scoreboard}
                    onNavigate={handleNavigate}
                  />
                )}

                {activePath === "citizen-portal-and-dashboard" && (
                  <CitizenPortalView
                    currentUser={currentUser}
                    tickets={tickets}
                    notifications={notifications}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onVerifyDecision={handleVerifyDecision}
                    onNavigate={handleNavigate}
                  />
                )}

                {activePath === "ai-camera-studio" && (
                  <AiCameraStudioView
                    userLocation={userLocation}
                    onLocationResolved={applyDetectedLocation}
                    onSendToComplaint={(draft) => {
                      setPrefillDraft(draft);
                      handleNavigate("complaint-generator-and-sla-routing");
                    }}
                  />
                )}

                {activePath === "complaint-generator-and-sla-routing" && (
                  <ComplaintGeneratorView
                    currentUser={currentUser}
                    tickets={tickets}
                    prefill={prefillDraft}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onTicketSubmitted={(ticket) => {
                      setSelectedTicketId(ticket.id);
                      refreshAll();
                    }}
                    onNavigate={handleNavigate}
                  />
                )}

                {activePath === "live-civic-gis-map" && (
                  <LiveGisMapView
                    tickets={tickets}
                    selectedTicketId={selectedTicketId}
                    onSelectTicket={setSelectedTicketId}
                    onNavigate={handleNavigate}
                    activeWardLabel={activeWardLabel}
                    userLocation={userLocation}
                    onLocationResolved={applyDetectedLocation}
                  />
                )}

                {activePath === "ticket-tracker-and-timeline" && (
                  <TicketTrackerView
                    currentUser={currentUser}
                    tickets={tickets}
                    selectedTicketId={selectedTicketId}
                    onSelectTicket={setSelectedTicketId}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onVerifyDecision={handleVerifyDecision}
                    onNavigate={handleNavigate}
                  />
                )}

                {activePath === "ai-verification-studio" && (
                  <AiVerificationStudioView
                    currentUser={currentUser}
                    tickets={tickets}
                    selectedTicketId={selectedTicketId}
                    onSelectTicket={setSelectedTicketId}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onUploadAfterPhoto={handleUploadAfterPhoto}
                    onVerifyDecision={handleVerifyDecision}
                    onNavigate={handleNavigate}
                  />
                )}

                {activePath === "authority-operations-and-escalation" && (
                  <AuthorityOpsView
                    currentUser={currentUser}
                    tickets={tickets}
                    scoreboard={scoreboard}
                    analytics={analytics}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onAssignOfficer={handleAssignOfficer}
                    onChangeStatus={handleChangeStatus}
                    onRunEscalation={handleRunEscalation}
                    onNavigate={handleNavigate}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      <OtpLoginModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={async (user) => {
          setCurrentUser(user);
          await refreshAll();
        }}
      />

      <OfflineIndicator />
    </div>
  );
}
