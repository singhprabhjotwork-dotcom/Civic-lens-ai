import crypto from "crypto";

export type IssueType =
  | "pothole"
  | "garbage"
  | "streetlight"
  | "water_leak"
  | "drain"
  | "other";

export type TicketLifecycleStatus =
  | "submitted"
  | "assigned"
  | "in_progress"
  | "fixed"
  | "citizen_verified"
  | "reopened";

export type UserRole = "citizen" | "officer" | "senior_officer" | "admin";

export interface SlaRule {
  departmentId: string;
  departmentName: string;
  slaHours: number;
}

export const SLA_ROUTING_TABLE: Record<IssueType, SlaRule> = {
  pothole: {
    departmentId: "dept-roads",
    departmentName: "Public Works & Roads",
    slaHours: 12,
  },
  garbage: {
    departmentId: "dept-sanitation",
    departmentName: "Sanitation & Solid Waste",
    slaHours: 8,
  },
  streetlight: {
    departmentId: "dept-electrical",
    departmentName: "Street Lighting & Electrical",
    slaHours: 6,
  },
  water_leak: {
    departmentId: "dept-water",
    departmentName: "Water & Drainage Authority",
    slaHours: 4,
  },
  drain: {
    departmentId: "dept-water",
    departmentName: "Water & Drainage Authority",
    slaHours: 6,
  },
  other: {
    departmentId: "dept-roads",
    departmentName: "Public Works & Roads",
    slaHours: 24,
  },
};

export const VALID_LIFECYCLE_TRANSITIONS: Record<
  TicketLifecycleStatus,
  TicketLifecycleStatus[]
> = {
  submitted: ["assigned", "in_progress"],
  assigned: ["in_progress", "fixed"],
  in_progress: ["fixed"],
  fixed: ["citizen_verified", "reopened"],
  citizen_verified: ["reopened"],
  reopened: ["assigned", "in_progress", "fixed"],
};

export const CONFIG = {
  port: Number(process.env.PORT || 3000),
  mergeRadiusMeters: Number(process.env.MERGE_RADIUS_M || 50),
  model: process.env.MODEL || "claude-sonnet-4-20250514",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  storageProvider: process.env.STORAGE_PROVIDER || "local",
  uploadDir:
    process.env.UPLOAD_DIR ||
    (process.env.VERCEL ? "/tmp/uploads" : "./uploads"),
  otpProvider: process.env.OTP_PROVIDER || "console",
  notifyProvider: process.env.NOTIFY_PROVIDER || "console",
  whatsappVerifyToken: process.env.WHATSAPP_VERIFY_TOKEN || "civic_lens_wa_verify",
  jwtSecret:
    process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16
      ? process.env.JWT_SECRET
      : process.env.VERCEL
      ? crypto
          .createHash("sha256")
          .update(
            process.env.VERCEL_PROJECT_PRODUCTION_URL ||
              process.env.VERCEL_URL ||
              "civic-lens-vercel"
          )
          .digest("hex")
      : crypto.randomBytes(32).toString("hex"),
  corsOrigins: [
    ...(process.env.CORS_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
    ...(process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? [`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`]
      : []),
  ],
};

/**
 * Computes the deterministic priority score for a civic ticket.
 * Formula: severity*10 + reports*3 + sensitive_site_bonus(15) + overdue_bonus(20)
 */
export function computePriorityScore(params: {
  severity: number;
  reportsCount: number;
  sensitiveSiteVisible: boolean;
  isOverdue: boolean;
}): number {
  const sev = Math.max(1, Math.min(5, Math.round(params.severity)));
  const reports = Math.max(1, Math.floor(params.reportsCount));
  const sensitiveBonus = params.sensitiveSiteVisible ? 15 : 0;
  const overdueBonus = params.isOverdue ? 20 : 0;
  return sev * 10 + reports * 3 + sensitiveBonus + overdueBonus;
}

/**
 * Calculates great-circle distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
