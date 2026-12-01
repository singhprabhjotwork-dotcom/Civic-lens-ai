import React, { useState, useRef, useEffect } from "react";
import { STITCH_ASSETS } from "../data/initialData";
import { ApiNotification, SessionUser, ViewPath } from "../types/civic";
import { formatRelativeTime } from "../lib/api";
import { PWAInstallButton } from "./PWAInstall";

interface HeaderProps {
  currentUser: SessionUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
  notifications: ApiNotification[];
  onMarkAllRead: () => void;
  onMarkRead: (id: string) => void;
  mobileMenuOpen: boolean;
  onToggleMobileMenu: () => void;
  activeWardLabel: string;
  locating: boolean;
  onDetectLocation: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  onOpenAuth,
  onLogout,
  onNavigate,
  notifications,
  onMarkAllRead,
  onMarkRead,
  mobileMenuOpen,
  onToggleMobileMenu,
  activeWardLabel,
  locating,
  onDetectLocation,
}) => {
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  return (
    <header className="fixed top-0 left-0 right-0 h-16 z-50 bg-surface-container-lowest/85 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.4)] border-b border-outline-variant/20 flex items-center justify-between px-4 sm:px-8">
      <div className="flex items-center gap-3 sm:gap-4 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          className="lg:hidden p-2 rounded-lg bg-surface-container-high/60 text-on-surface hover:bg-surface-container-high transition-colors"
        >
          <span className="material-symbols-outlined text-xl">
            {mobileMenuOpen ? "close" : "menu"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("overview-and-landing")}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg py-1 pr-2"
        >
          {!logoFailed ? (
            <img
              alt="Civic Lens AI Logo"
              className="h-8 w-8 rounded-lg object-contain shrink-0"
              referrerPolicy="no-referrer"
              src={STITCH_ASSETS.logo}
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-primary-container to-secondary-container flex items-center justify-center text-white shrink-0 shadow-[0_0_12px_rgba(160,120,255,0.4)]">
              <span className="material-symbols-outlined text-lg">lens_blur</span>
            </div>
          )}
          <div className="flex flex-col min-w-0">
            <span className="font-display text-[17px] sm:text-[18px] font-semibold text-on-surface tracking-tight leading-none whitespace-nowrap">
              Civic Lens AI
            </span>
            <span className="text-[11px] font-semibold tracking-wide text-primary leading-tight whitespace-nowrap hidden sm:block">
              Making Every Civic Voice Count
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={onDetectLocation}
          title="Click to detect your current location"
          className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1 rounded-full bg-surface-container-high/70 hover:bg-surface-container-high transition-colors max-w-[200px] sm:max-w-xs"
        >
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-tertiary opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-tertiary" />
          </span>
          <span className="text-[11px] font-medium text-on-surface-variant truncate">
            {locating ? "Detecting..." : activeWardLabel}
          </span>
          <span className={`material-symbols-outlined text-xs text-tertiary shrink-0 ${locating ? "animate-spin" : ""}`}>
            {locating ? "refresh" : "my_location"}
          </span>
        </button>
      </div>

      <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
        <PWAInstallButton />

        {currentUser ? (
          <button
            type="button"
            onClick={onOpenAuth}
            className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-container-low hover:bg-surface-container-high transition-colors"
          >
            <span className="material-symbols-outlined text-tertiary text-sm">
              verified_user
            </span>
            <span className="text-[11px] font-semibold text-on-surface-variant whitespace-nowrap">
              {currentUser.name}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-3.5 py-1.5 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold hover:brightness-110 transition-all whitespace-nowrap"
          >
            Sign In
          </button>
        )}

        {/* Notifications Popover */}
        <div className="relative" ref={notifRef}>
          <button
            aria-label="Notifications"
            onClick={() => {
              setNotifOpen((prev) => !prev);
              setProfileOpen(false);
            }}
            className="relative p-2 rounded-lg hover:bg-surface-container-high hover:text-on-surface text-on-surface-variant transition-colors"
            type="button"
          >
            <span className="material-symbols-outlined text-xl">notifications</span>
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container text-[10px] font-bold tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-surface-container-low border border-outline-variant/40 shadow-2xl p-4 z-50">
              <div className="flex items-center justify-between pb-3 border-b border-outline-variant/25">
                <div>
                  <h3 className="font-display text-sm font-semibold text-on-surface">
                    Ward 7 Dispatch Alerts
                  </h3>
                  <p className="text-xs text-on-surface-variant">
                    {unreadCount} unread updates
                  </p>
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="text-xs font-medium text-primary hover:text-primary-fixed transition-colors"
                  >
                    Mark all read
                  </button>
                )}
              </div>

              <div className="mt-3 flex flex-col gap-2 max-h-72 overflow-y-auto">
                {notifications.length === 0 ? (
                  <p className="text-xs text-outline py-4 text-center">
                    No dispatch alerts yet.
                  </p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        onMarkRead(n.id);
                        setNotifOpen(false);
                        onNavigate(
                          "ticket-tracker-and-timeline",
                          n.ticketId || undefined
                        );
                      }}
                      className={`w-full text-left p-3 rounded-xl transition-colors ${
                        !n.isRead
                          ? "bg-surface-container-high/80 hover:bg-surface-container-high"
                          : "bg-surface-container/40 hover:bg-surface-container-high/50 opacity-80"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-on-surface">
                          {n.title}
                        </span>
                        <span className="text-[11px] font-mono text-outline shrink-0">
                          {formatRelativeTime(n.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-on-surface-variant mt-1 leading-relaxed">
                        {n.message}
                      </p>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Profile Popover */}
        <div className="relative pl-1" ref={profileRef}>
          <button
            type="button"
            onClick={() => {
              setProfileOpen((prev) => !prev);
              setNotifOpen(false);
            }}
            aria-label="Account Menu"
            className="flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {!avatarFailed ? (
              <img
                alt="Account Profile"
                className="w-8 h-8 rounded-full object-cover ring-2 ring-primary/40 shadow-[0_0_12px_rgba(160,120,255,0.35)]"
                referrerPolicy="no-referrer"
                src={STITCH_ASSETS.avatar}
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center font-bold text-xs ring-2 ring-primary/40">
                CL
              </div>
            )}
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-surface-container-low border border-outline-variant/40 shadow-2xl p-4 z-50">
              {currentUser ? (
                <>
                  <div className="flex items-center gap-3 pb-3 border-b border-outline-variant/25">
                    <div className="w-10 h-10 rounded-full bg-primary/20 text-primary flex items-center justify-center font-bold text-xs uppercase">
                      {currentUser.role.slice(0, 3)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-on-surface truncate">
                        {currentUser.name}
                      </div>
                      <div className="text-xs text-tertiary font-mono">
                        {currentUser.phone} • {currentUser.role.replace("_", " ")}
                      </div>
                    </div>
                  </div>
                  <div className="pt-3 flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onOpenAuth();
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-surface-container-high hover:bg-surface-bright text-xs font-medium text-on-surface text-left"
                    >
                      Switch Account / Role
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout();
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-error-container/30 hover:bg-error-container/50 text-xs font-medium text-error text-left"
                    >
                      Sign Out
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-3">
                  <p className="text-xs text-on-surface-variant">
                    Sign in with your mobile number to submit verified civic
                    reports, confirm repairs, or access officer tools.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onOpenAuth();
                    }}
                    className="w-full py-2 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold"
                  >
                    Sign In with Phone Code
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
