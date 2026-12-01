import React from "react";
import { SessionUser, ViewPath } from "../types/civic";

interface SidebarProps {
  activePath: ViewPath;
  onNavigate: (path: ViewPath) => void;
  verifiedRate: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  currentUser: SessionUser | null;
}

interface SidebarItem {
  path: ViewPath;
  label: string;
  icon: string;
  roles?: Array<"citizen" | "officer" | "senior_officer" | "admin">;
}

const SIDEBAR_ITEMS: SidebarItem[] = [
  { path: "overview-and-landing", label: "Overview & Landing", icon: "dashboard" },
  {
    path: "admin-dashboard",
    label: "Super Admin Console",
    icon: "admin_panel_settings",
    roles: ["admin"],
  },
  {
    path: "authority-operations-and-escalation",
    label: "Officer Operations",
    icon: "shield",
    roles: ["officer", "senior_officer", "admin"],
  },
  { path: "citizen-portal-and-dashboard", label: "Citizen Dashboard", icon: "person" },
  { path: "ai-camera-studio", label: "AI Reporting Studio", icon: "photo_camera" },
  {
    path: "complaint-generator-and-sla-routing",
    label: "Complaint Generator",
    icon: "assignment_late",
  },
  { path: "live-civic-gis-map", label: "Live Civic Map", icon: "map" },
  { path: "ticket-tracker-and-timeline", label: "Complaint Tracking", icon: "timeline" },
  { path: "ai-verification-studio", label: "AI Verification", icon: "flaky" },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activePath,
  onNavigate,
  verifiedRate,
  mobileOpen,
  onCloseMobile,
  currentUser,
}) => {
  const handleNav = (path: ViewPath) => {
    onNavigate(path);
    onCloseMobile();
  };

  const visibleItems = SIDEBAR_ITEMS.filter((item) => {
    if (!item.roles) return true;
    return Boolean(currentUser && item.roles.includes(currentUser.role));
  });

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 top-16 bg-black/60 backdrop-blur-xs z-30 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed left-0 top-16 bottom-0 w-72 bg-surface-container-lowest/95 backdrop-blur-xl shadow-[1px_0_16px_rgba(0,0,0,0.5)] border-r border-outline-variant/15 z-40 flex flex-col justify-between py-4 overflow-y-auto transition-transform duration-200 lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex flex-col gap-4 px-2">
          <div className="px-3 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-outline">
              Core Navigation
            </span>
            {currentUser && (
              <span className="text-[10px] font-mono uppercase text-primary">
                {currentUser.role.replace("_", " ")}
              </span>
            )}
          </div>

          <nav className="flex flex-col gap-1" aria-label="Core Navigation">
            {visibleItems.map((item) => {
              const isActive = activePath === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => handleNav(item.path)}
                  className={`flex items-center gap-2.5 px-4 py-2.5 rounded-lg text-[14px] text-left transition-all whitespace-nowrap ${
                    isActive
                      ? "bg-primary-container text-on-primary-container font-bold shadow-[0_0_16px_rgba(160,120,255,0.25)]"
                      : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface font-normal"
                  }`}
                >
                  <span className="material-symbols-outlined text-lg shrink-0">
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="px-3 mt-4">
          <div className="p-3 rounded-xl bg-surface-container-low/80 border border-outline-variant/20 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="material-symbols-outlined text-secondary text-base">
                speed
              </span>
              <span className="text-[11px] font-semibold text-on-surface-variant">
                Verified Fix Rate
              </span>
            </div>
            <span className="text-[11px] font-mono text-tertiary font-bold tabular-nums">
              {verifiedRate}
            </span>
          </div>
        </div>
      </aside>
    </>
  );
};
