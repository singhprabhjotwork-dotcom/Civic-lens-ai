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

export type PriorityLevel = "critical" | "high" | "medium" | "low";

export type UserRole = "citizen" | "officer" | "senior_officer" | "admin";

export interface SlaRule {
  departmentId: string;
  departmentName: string;
  slaHours: number;
  label: string;
}

export const SLA_ROUTING_TABLE: Record<IssueType, SlaRule> = {
  pothole: {
    departmentId: "dept-roads",
    departmentName: "Public Works & Roads",
    slaHours: 12,
    label: "Pothole & Roadway",
  },
  garbage: {
    departmentId: "dept-sanitation",
    departmentName: "Sanitation & Solid Waste",
    slaHours: 8,
    label: "Garbage & Illegal Dumping",
  },
  streetlight: {
    departmentId: "dept-electrical",
    departmentName: "Street Lighting & Electrical",
    slaHours: 6,
    label: "Streetlight & Electrical",
  },
  water_leak: {
    departmentId: "dept-water",
    departmentName: "Water & Drainage Authority",
    slaHours: 4,
    label: "Water Main Leak",
  },
  drain: {
    departmentId: "dept-water",
    departmentName: "Water & Drainage Authority",
    slaHours: 6,
    label: "Stormwater & Drain",
  },
  other: {
    departmentId: "dept-roads",
    departmentName: "Public Works & Roads",
    slaHours: 24,
    label: "Other Civic Issue",
  },
};

export const VALID_LIFECYCLE_TRANSITIONS: Record<
  TicketLifecycleStatus,
  TicketLifecycleStatus[]
> = {
  submitted: ["assigned", "in_progress", "fixed"],
  assigned: ["in_progress", "fixed"],
  in_progress: ["fixed"],
  fixed: ["citizen_verified", "reopened"],
  citizen_verified: [],
  reopened: ["assigned", "in_progress", "fixed"],
};

export const INDIA_CENTER = { lat: 22.5937, lng: 78.9629 };

export const INDIA_BOUNDS = {
  minLat: 6.5,
  maxLat: 37.5,
  minLng: 68.0,
  maxLng: 97.5,
};

function resolveOtpProvider(): "msg91" | "2factor" | "twilio" | "unconfigured" {
  const explicit = String(process.env.OTP_PROVIDER || "")
    .trim()
    .toLowerCase();
  if (explicit === "msg91" || explicit === "2factor" || explicit === "twilio") {
    return explicit;
  }
  if (process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID) return "msg91";
  if (process.env.TWOFACTOR_API_KEY) return "2factor";
  if (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_FROM_NUMBER
  ) {
    return "twilio";
  }
  return "unconfigured";
}

export const CONFIG = {
  port: Number(process.env.PORT || 3000),
  isProduction:
    process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL),
  mergeRadiusMeters: Number(process.env.MERGE_RADIUS_M || 50),
  model: process.env.MODEL || "gemini-4-hydrogen",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  storageProvider: process.env.STORAGE_PROVIDER || "local",
  uploadDir:
    process.env.UPLOAD_DIR ||
    (process.env.VERCEL ? "/tmp/uploads" : "./uploads"),
  otpProvider: resolveOtpProvider(),
  otpExpirySeconds: 300,
  otpResendCooldownSeconds: 30,
  otpMaxAttempts: 5,
  msg91AuthKey: process.env.MSG91_AUTH_KEY || "",
  msg91TemplateId: process.env.MSG91_TEMPLATE_ID || "",
  msg91SenderId: process.env.MSG91_SENDER_ID || "CIVCLN",
  twoFactorApiKey: process.env.TWOFACTOR_API_KEY || "",
  twoFactorTemplateName: process.env.TWOFACTOR_TEMPLATE_NAME || "",
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || "",
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || "",
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER || "",
  adminPhone:
    validateIndianPhone(process.env.ADMIN_PHONE || "9473342939") ||
    "+919473342939",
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
              "civic-lens-india-vercel"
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

export function derivePriorityLevel(score: number): PriorityLevel {
  if (score >= 70) return "critical";
  if (score >= 50) return "high";
  if (score >= 30) return "medium";
  return "low";
}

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

export function computeTextSimilarity(textA: string, textB: string): number {
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );
  const a = tokenize(textA);
  const b = tokenize(textB);
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const w of a) {
    if (b.has(w)) intersection += 1;
  }
  return intersection / (a.size + b.size - intersection);
}

export function validateIndianPhone(raw: string): string | null {
  const cleaned = String(raw || "").replace(/[^\d+]/g, "");
  // Accept +91XXXXXXXXXX or 10 digits starting 6-9
  if (/^\+91[6-9]\d{9}$/.test(cleaned)) return cleaned;
  if (/^91[6-9]\d{9}$/.test(cleaned)) return `+${cleaned}`;
  if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
  return null;
}

export function isValidIndiaCoordinate(lat: number | null, lng: number | null): boolean {
  if (lat === null || lng === null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    lat >= INDIA_BOUNDS.minLat &&
    lat <= INDIA_BOUNDS.maxLat &&
    lng >= INDIA_BOUNDS.minLng &&
    lng <= INDIA_BOUNDS.maxLng
  );
}
