import "dotenv/config";
import crypto from "crypto";
import express, { NextFunction, Request, Response } from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import {
  computePriorityScore,
  CONFIG,
  derivePriorityLevel,
  haversineDistanceMeters,
  IssueType,
  SLA_ROUTING_TABLE,
  TicketLifecycleStatus,
  UserRole,
  VALID_LIFECYCLE_TRANSITIONS,
  validateIndianPhone,
} from "./server/config.ts";
import { db, initDatabase } from "./server/db.ts";
import {
  analyzeCivicPhoto,
  compareBeforeAfterPhotos,
  dispatchNotification,
  OtpDeliveryError,
  otpProvider,
  storageProvider,
} from "./server/providers.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

initDatabase();

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "12mb" }));

// ============================================================================
// Security: CORS Allowlist & Rate Limiter
// ============================================================================

function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>(CONFIG.corsOrigins);
  if (process.env.APP_URL && process.env.APP_URL !== "MY_APP_URL") {
    try {
      allowed.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore malformed APP_URL
    }
  }
  return allowed;
}

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const allowed = getAllowedOrigins();

  const isSameHost =
    origin &&
    host &&
    (() => {
      try {
        return new URL(origin).host === String(host);
      } catch {
        return false;
      }
    })();

  if (origin && (allowed.has(origin) || isSameHost)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With"
  );
  res.setHeader(
    "Permissions-Policy",
    "geolocation=(self), camera=(self), microphone=()"
  );
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(keyPrefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (bucket.count >= maxRequests) {
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Please wait before trying again.",
        },
      });
      return;
    }
    bucket.count += 1;
    next();
  };
}

// ============================================================================
// JWT HttpOnly Cookie Auth Helpers
// ============================================================================

interface AuthUser {
  id: string;
  phone: string;
  name: string;
  role: UserRole;
  departmentId: string | null;
  city?: string;
}

function logAdminAudit(params: {
  actor: AuthUser;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
}): void {
  db.prepare(
    `INSERT INTO admin_audit_logs (id, actor_id, actor_phone, actor_name, action, target_type, target_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `aud-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    params.actor.id,
    params.actor.phone,
    params.actor.name,
    params.action,
    params.targetType,
    params.targetId,
    params.details,
    new Date().toISOString()
  );
}

function signJwt(payload: Record<string, unknown>, ttlSeconds = 86400 * 7): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
    "base64url"
  );
  const body = Buffer.from(
    JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", CONFIG.jwtSecret)
    .update(`${header}.${body}`)
    .digest("base64url");
  return `${header}.${body}.${sig}`;
}

function verifyJwt(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = crypto
      .createHmac("sha256", CONFIG.jwtSecret)
      .update(`${header}.${body}`)
      .digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expected);
    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (typeof parsed.exp === "number" && parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const pair of cookieHeader.split(";")) {
    const idx = pair.indexOf("=");
    if (idx > -1) {
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function getAuthenticatedUser(req: Request): AuthUser | null {
  const cookies = parseCookies(req.headers.cookie);
  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : undefined;
  const token = cookies["cl_session"] || bearer;
  if (!token) return null;
  const claims = verifyJwt(token);
  if (!claims || typeof claims.sub !== "string") return null;
  const row = db
    .prepare(
      "SELECT id, phone, name, role, department_id, is_suspended, city FROM users WHERE id = ?"
    )
    .get(claims.sub) as
    | {
        id: string;
        phone: string;
        name: string;
        role: UserRole;
        department_id: string | null;
        is_suspended?: number;
        city?: string;
      }
    | undefined;
  if (!row || row.is_suspended === 1) return null;
  return {
    id: row.id,
    phone: row.phone,
    name: row.name,
    role: row.role,
    departmentId: row.department_id,
    city: row.city || "New Delhi",
  };
}

function setSessionCookie(req: Request, res: Response, userId: string): void {
  const token = signJwt({ sub: userId });
  const isHttps =
    req.secure || req.headers["x-forwarded-proto"] === "https";
  const attrs = [
    `cl_session=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${86400 * 7}`,
  ];
  if (isHttps) {
    attrs.push("Secure", "SameSite=None", "Partitioned");
  } else {
    attrs.push("SameSite=Lax");
  }
  res.setHeader("Set-Cookie", attrs.join("; "));
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "Please sign in with Phone OTP to perform this action.",
      },
    });
    return;
  }
  (req as Request & { user: AuthUser }).user = user;
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({
        error: { code: "UNAUTHORIZED", message: "Authentication required." },
      });
      return;
    }
    if (!roles.includes(user.role)) {
      res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: `Role '${user.role}' is not permitted for this operation.`,
        },
      });
      return;
    }
    (req as Request & { user: AuthUser }).user = user;
    next();
  };
}

function verifyMutationOrigin(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const customHeader = req.headers["x-requested-with"];
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === String(host) || getAllowedOrigins().has(origin)) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  if (customHeader === "CivicLensApp" || !origin) {
    next();
    return;
  }
  res.status(403).json({
    error: { code: "ORIGIN_REJECTED", message: "Origin verification failed." },
  });
}

app.use("/api", verifyMutationOrigin);

// ============================================================================
// Helper Queries & Formatters
// ============================================================================

function computeIsOverdue(row: {
  deadline_at: string;
  status: string;
}): boolean {
  if (row.status === "citizen_verified" || row.status === "fixed") return false;
  return Date.parse(row.deadline_at) < Date.now();
}

function formatTicketRow(row: Record<string, unknown>) {
  const isOverdue = computeIsOverdue({
    deadline_at: String(row.deadline_at),
    status: String(row.status),
  });
  const priority = computePriorityScore({
    severity: Number(row.severity),
    reportsCount: Number(row.reports_count),
    sensitiveSiteVisible: Boolean(row.sensitive_site_visible),
    isOverdue,
  });

  const dept = db
    .prepare("SELECT name FROM departments WHERE id = ?")
    .get(String(row.department_id)) as { name: string } | undefined;

  const officer = row.assigned_officer_id
    ? (db
        .prepare("SELECT id, name, phone FROM users WHERE id = ?")
        .get(String(row.assigned_officer_id)) as
        | { id: string; name: string; phone: string }
        | undefined)
    : undefined;

  const reporter = db
    .prepare("SELECT id, name, phone FROM users WHERE id = ?")
    .get(String(row.reporter_id)) as
    | { id: string; name: string; phone: string }
    | undefined;

  return {
    id: String(row.id),
    code: String(row.code),
    ward: String(row.ward),
    city: String(row.city || "New Delhi"),
    remarks: String(row.remarks || ""),
    issueType: String(row.issue_type) as IssueType,
    title: String(row.title),
    shortDescription: String(row.short_description),
    complaintDraft: String(row.complaint_draft),
    aiReason: String(row.ai_reason),
    severity: Number(row.severity),
    confidence: Number(row.confidence),
    sensitiveSiteVisible: Boolean(row.sensitive_site_visible),
    status: String(row.status) as TicketLifecycleStatus,
    departmentId: String(row.department_id),
    departmentName: dept?.name || "Public Works & Roads",
    assignedOfficerId: row.assigned_officer_id ? String(row.assigned_officer_id) : null,
    assignedOfficerName: officer?.name || null,
    reporterId: String(row.reporter_id),
    reporterName: reporter?.name || "Verified Citizen",
    lat: Number(row.lat),
    lng: Number(row.lng),
    address: String(row.address),
    reportsCount: Number(row.reports_count),
    priorityScore: priority,
    isOverdue,
    escalationLevel: Number(row.escalation_level),
    reopenCount: Number(row.reopen_count),
    beforePhotoUrl: String(row.before_photo_url),
    afterPhotoUrl: row.after_photo_url ? String(row.after_photo_url) : null,
    aiVerify:
      row.ai_verify_same_place !== null
        ? {
            samePlace: Boolean(row.ai_verify_same_place),
            isRepaired: Boolean(row.ai_verify_repaired),
            confidence: Number(row.ai_verify_confidence || 0),
            reason: String(row.ai_verify_reason || ""),
          }
        : null,
    deadlineAt: String(row.deadline_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
  };
}

function resolveBase64FromInput(params: {
  imageBase64?: string;
  mimeType?: string;
  samplePath?: string;
}): { base64: string; mimeType: string } | null {
  if (params.imageBase64 && typeof params.imageBase64 === "string") {
    return {
      base64: params.imageBase64,
      mimeType: params.mimeType || "image/jpeg",
    };
  }
  if (params.samplePath && typeof params.samplePath === "string") {
    if (params.samplePath.startsWith("/src/assets/images/")) {
      const relPath = params.samplePath.slice(1);
      const candidates = [
        path.resolve(__dirname, relPath),
        path.resolve(process.cwd(), relPath),
        path.resolve(process.cwd(), "dist", relPath),
      ];
      for (const candidate of candidates) {
        if (
          candidate.endsWith(path.basename(relPath)) &&
          fs.existsSync(candidate)
        ) {
          return {
            base64: fs.readFileSync(candidate).toString("base64"),
            mimeType: candidate.endsWith(".png") ? "image/png" : "image/jpeg",
          };
        }
      }
    }
    if (params.samplePath.startsWith("/uploads/")) {
      const safeRoot = path.resolve(CONFIG.uploadDir);
      const target = path.resolve(safeRoot, path.basename(params.samplePath));
      if (target.startsWith(safeRoot + path.sep) && fs.existsSync(target)) {
        return {
          base64: fs.readFileSync(target).toString("base64"),
          mimeType: target.endsWith(".png") ? "image/png" : "image/jpeg",
        };
      }
    }
  }
  return null;
}

// ============================================================================
// Static Uploads Serving (with strict path confinement)
// ============================================================================

app.get("/uploads/:filename", (req: Request, res: Response) => {
  const safeDir = path.resolve(CONFIG.uploadDir);
  const safeName = path.basename(String(req.params.filename || ""));
  const fullPath = path.resolve(safeDir, safeName);
  if (!fullPath.startsWith(safeDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Photo not found." } });
    return;
  }
  res.sendFile(fullPath);
});

// ============================================================================
// Health & OpenAPI Spec
// ============================================================================

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "civic-lens-ai",
    mergeRadiusMeters: CONFIG.mergeRadiusMeters,
    storageProvider: CONFIG.storageProvider,
    otpProvider: CONFIG.otpProvider,
    notifyProvider: CONFIG.notifyProvider,
  });
});

app.get("/api/openapi.json", (_req: Request, res: Response) => {
  res.json({
    openapi: "3.1.0",
    info: {
      title: "Civic Lens AI API",
      version: "1.0.0",
      description:
        "Civic issue reporting, 50m Haversine deduplication, SLA routing, lifecycle tracking, AI verification, escalation, and scoreboard API.",
    },
    paths: {
      "/api/health": { get: { summary: "Service health check" } },
      "/api/auth/request-otp": { post: { summary: "Request hashed phone OTP (5m expiry)" } },
      "/api/auth/verify-otp": { post: { summary: "Verify OTP and set HttpOnly JWT cookie" } },
      "/api/auth/me": { get: { summary: "Get current authenticated session user" } },
      "/api/analyze-issue": { post: { summary: "Run AI Vision analysis on civic photo" } },
      "/api/tickets": {
        get: { summary: "List paginated, priority-sorted tickets with filters" },
        post: { summary: "Create or 50m-merge civic ticket" },
      },
      "/api/tickets/{id}": { get: { summary: "Get ticket details, reports, photos, timeline" } },
      "/api/tickets/{id}/assign": { patch: { summary: "Assign ticket to officer" } },
      "/api/tickets/{id}/status": { patch: { summary: "Transition ticket lifecycle status" } },
      "/api/tickets/{id}/after-photo": { post: { summary: "Upload after photo & run AI before/after check" } },
      "/api/tickets/{id}/verify": { post: { summary: "Citizen confirm or reopen repair" } },
      "/api/tickets/escalate-run": { post: { summary: "Run overdue ticket escalation sweep (L1->L2->L3)" } },
      "/api/scoreboard": { get: { summary: "Public department efficiency scoreboard" } },
      "/api/analytics": { get: { summary: "Ward operational analytics for Authority dashboard" } },
      "/api/webhook/whatsapp": { post: { summary: "WhatsApp Business incoming photo + location webhook" } },
    },
  });
});

app.get("/api/docs", (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(`<!doctype html><html><head><title>Civic Lens AI API Spec</title></head>
  <body style="font-family:system-ui;background:#0f131d;color:#dfe2f1;padding:2rem;">
  <h1>Civic Lens AI — REST API</h1>
  <p>OpenAPI 3.1 JSON available at <a style="color:#d0bcff" href="/api/openapi.json">/api/openapi.json</a></p>
  </body></html>`);
});

// ============================================================================
// Auth Routes (Phone OTP + HttpOnly JWT Cookie)
// ============================================================================

app.post(
  "/api/auth/request-otp",
  rateLimit("otp-req", 6, 15 * 60_000),
  async (req: Request, res: Response) => {
    const rawPhone = String(req.body?.phone || "").trim();
    const phone = validateIndianPhone(rawPhone);
    if (!phone) {
      res.status(400).json({
        error: {
          code: "INVALID_PHONE",
          message: "Enter a valid 10-digit Indian mobile number with +91 country code.",
        },
      });
      return;
    }

    const rawPortal = String(req.body?.loginPortal || "")
      .trim()
      .toLowerCase();
    const loginPortal: UserRole | null =
      rawPortal === "citizen" ||
      rawPortal === "officer" ||
      rawPortal === "senior_officer" ||
      rawPortal === "admin"
        ? (rawPortal as UserRole)
        : null;

    const existingUser = db
      .prepare("SELECT id, role, is_suspended FROM users WHERE phone = ?")
      .get(phone) as
      | { id: string; role: UserRole; is_suspended?: number }
      | undefined;
    if (existingUser?.is_suspended === 1) {
      res.status(403).json({
        error: {
          code: "ACCOUNT_SUSPENDED",
          message: "This account has been suspended by the administrator.",
        },
      });
      return;
    }

    const isSuperAdminPhone = phone === CONFIG.adminPhone;
    const effectiveRole: UserRole = isSuperAdminPhone
      ? "admin"
      : existingUser?.role || "citizen";

    if (loginPortal === "admin") {
      if (!isSuperAdminPhone && existingUser?.role !== "admin") {
        res.status(403).json({
          error: {
            code: "UNAUTHORIZED_ADMIN_LOGIN",
            message:
              "This mobile number is not registered for Super Administrator access.",
          },
        });
        return;
      }
    } else if (loginPortal === "officer") {
      if (!existingUser || existingUser.role !== "officer") {
        res.status(403).json({
          error: {
            code: "UNAUTHORIZED_OFFICER_LOGIN",
            message:
              "This mobile number is not authorized as a Municipal Officer. Ask the Super Admin to authorize your number.",
          },
        });
        return;
      }
    } else if (loginPortal === "senior_officer") {
      if (!existingUser || existingUser.role !== "senior_officer") {
        res.status(403).json({
          error: {
            code: "UNAUTHORIZED_SENIOR_OFFICER_LOGIN",
            message:
              "This mobile number is not authorized as a Senior Officer. Ask the Super Admin to authorize your number.",
          },
        });
        return;
      }
    } else if (loginPortal === "citizen") {
      if (isSuperAdminPhone || (existingUser && effectiveRole !== "citizen")) {
        res.status(403).json({
          error: {
            code: "USE_DESIGNATED_PORTAL",
            message:
              "This mobile number belongs to an Officer or Administrator account. Switch to your designated login tab.",
          },
        });
        return;
      }
    }

    // Enforce 30-second resend cooldown per phone number
    const latestOtp = db
      .prepare(
        "SELECT id, created_at FROM otp_codes WHERE phone = ? AND consumed = 0 ORDER BY created_at DESC LIMIT 1"
      )
      .get(phone) as { id: string; created_at: string } | undefined;

    if (latestOtp) {
      const elapsedMs = Date.now() - Date.parse(latestOtp.created_at);
      const cooldownMs = CONFIG.otpResendCooldownSeconds * 1000;
      if (Number.isFinite(elapsedMs) && elapsedMs < cooldownMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((cooldownMs - elapsedMs) / 1000)
        );
        res.status(429).json({
          error: {
            code: "OTP_COOLDOWN",
            message: `Please wait ${retryAfterSeconds}s before requesting a new OTP.`,
            retryAfterSeconds,
          },
        });
        return;
      }
    }

    // Invalidate prior unconsumed OTPs so only the newest code is valid
    db.prepare(
      "UPDATE otp_codes SET consumed = 1 WHERE phone = ? AND consumed = 0"
    ).run(phone);

    const otpId = `otp-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto
      .createHash("sha256")
      .update(`${phone}:${code}:${CONFIG.jwtSecret}`)
      .digest("hex");
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + CONFIG.otpExpirySeconds * 1000
    ).toISOString();

    db.prepare(
      `INSERT INTO otp_codes (id, phone, code_hash, expires_at, attempts, consumed, created_at)
       VALUES (?, ?, ?, ?, 0, 0, ?)`
    ).run(otpId, phone, codeHash, expiresAt, nowIso);

    try {
      const delivery = await otpProvider.sendOtp(phone, code);
      res.json({
        delivered: delivery.delivered,
        phoneMasked: phone.replace(/(\+91)(\d{2})\d{5}(\d{3})/, "$1 $2*****$3"),
        expiresInSeconds: CONFIG.otpExpirySeconds,
        cooldownSeconds: CONFIG.otpResendCooldownSeconds,
      });
    } catch (err) {
      // Mark undelivered OTP consumed so cooldown doesn't trap a failed send
      db.prepare("UPDATE otp_codes SET consumed = 1 WHERE id = ?").run(otpId);
      if (err instanceof OtpDeliveryError) {
        res.status(err.statusCode).json({
          error: { code: err.code, message: err.message },
        });
        return;
      }
      res.status(502).json({
        error: {
          code: "SMS_DELIVERY_FAILED",
          message:
            err instanceof Error
              ? err.message
              : "Could not send SMS verification code. Please try again.",
        },
      });
    }
  }
);

app.post(
  "/api/auth/verify-otp",
  rateLimit("otp-verify", 12, 15 * 60_000),
  (req: Request, res: Response) => {
    const phone = validateIndianPhone(String(req.body?.phone || "").trim());
    const code = String(req.body?.code || "").trim();

    if (!phone || !/^\d{6}$/.test(code)) {
      res.status(400).json({
        error: {
          code: "INVALID_INPUT",
          message: "Valid Indian mobile number (+91) and 6-digit OTP are required.",
        },
      });
      return;
    }

    const otpRow = db
      .prepare(
        `SELECT * FROM otp_codes
         WHERE phone = ? AND consumed = 0
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(phone) as
      | { id: string; code_hash: string; expires_at: string; attempts: number }
      | undefined;

    if (!otpRow) {
      res.status(400).json({
        error: {
          code: "OTP_NOT_FOUND",
          message: "No active OTP code found. Please request a new SMS code.",
        },
      });
      return;
    }

    if (Date.parse(otpRow.expires_at) < Date.now()) {
      db.prepare("UPDATE otp_codes SET consumed = 1 WHERE id = ?").run(
        otpRow.id
      );
      res.status(400).json({
        error: {
          code: "OTP_EXPIRED",
          message: "Verification code expired after 5 minutes. Request a new code.",
        },
      });
      return;
    }

    if (otpRow.attempts >= CONFIG.otpMaxAttempts) {
      db.prepare("UPDATE otp_codes SET consumed = 1 WHERE id = ?").run(
        otpRow.id
      );
      res.status(429).json({
        error: {
          code: "OTP_LOCKED",
          message: "Too many incorrect attempts. Please request a new OTP code.",
        },
      });
      return;
    }

    const expectedHash = crypto
      .createHash("sha256")
      .update(`${phone}:${code}:${CONFIG.jwtSecret}`)
      .digest("hex");

    const hashBuf = Buffer.from(otpRow.code_hash);
    const expectedBuf = Buffer.from(expectedHash);
    if (
      hashBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(hashBuf, expectedBuf)
    ) {
      const nextAttempts = otpRow.attempts + 1;
      const shouldLock = nextAttempts >= CONFIG.otpMaxAttempts;
      db.prepare(
        "UPDATE otp_codes SET attempts = ?, consumed = ? WHERE id = ?"
      ).run(nextAttempts, shouldLock ? 1 : 0, otpRow.id);
      const remaining = Math.max(0, CONFIG.otpMaxAttempts - nextAttempts);
      res.status(shouldLock ? 429 : 401).json({
        error: {
          code: shouldLock ? "OTP_LOCKED" : "OTP_MISMATCH",
          message: shouldLock
            ? "Maximum incorrect OTP attempts reached. Request a new code."
            : `Incorrect verification code. ${remaining} attempt(s) remaining.`,
        },
      });
      return;
    }

    // Consume OTP immediately so it can never be reused
    db.prepare("UPDATE otp_codes SET consumed = 1 WHERE id = ?").run(otpRow.id);

    const rawName = String(req.body?.name || "")
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, 80);

    let user = db
      .prepare(
        "SELECT id, phone, name, role, department_id, is_suspended, city FROM users WHERE phone = ?"
      )
      .get(phone) as
      | {
          id: string;
          phone: string;
          name: string;
          role: UserRole;
          department_id: string | null;
          is_suspended?: number;
          city?: string;
        }
      | undefined;

    if (user?.is_suspended === 1) {
      res.status(403).json({
        error: {
          code: "ACCOUNT_SUSPENDED",
          message: "This account has been suspended by the administrator.",
        },
      });
      return;
    }

    const rawPortal = String(req.body?.loginPortal || "")
      .trim()
      .toLowerCase();
    const loginPortal: UserRole | null =
      rawPortal === "citizen" ||
      rawPortal === "officer" ||
      rawPortal === "senior_officer" ||
      rawPortal === "admin"
        ? (rawPortal as UserRole)
        : null;

    const isSuperAdminPhone = phone === CONFIG.adminPhone;

    if (loginPortal === "admin" && !isSuperAdminPhone && user?.role !== "admin") {
      res.status(403).json({
        error: {
          code: "UNAUTHORIZED_ADMIN_LOGIN",
          message: "This mobile number is not authorized for Administrator access.",
        },
      });
      return;
    }
    if (loginPortal === "officer" && user?.role !== "officer") {
      res.status(403).json({
        error: {
          code: "UNAUTHORIZED_OFFICER_LOGIN",
          message: "This mobile number is not authorized as a Municipal Officer.",
        },
      });
      return;
    }
    if (loginPortal === "senior_officer" && user?.role !== "senior_officer") {
      res.status(403).json({
        error: {
          code: "UNAUTHORIZED_SENIOR_OFFICER_LOGIN",
          message: "This mobile number is not authorized as a Senior Officer.",
        },
      });
      return;
    }
    if (
      loginPortal === "citizen" &&
      (isSuperAdminPhone || (user && user.role !== "citizen"))
    ) {
      res.status(403).json({
        error: {
          code: "USE_DESIGNATED_PORTAL",
          message: "Staff and Administrator accounts must sign in on their designated tab.",
        },
      });
      return;
    }

    if (!user) {
      const newId = `usr-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
      // Citizens can never self-register as officers or admins
      const assignedRole: UserRole = isSuperAdminPhone ? "admin" : "citizen";
      const newName =
        rawName.length >= 2
          ? rawName
          : isSuperAdminPhone
          ? "Super Administrator"
          : `Citizen (${phone.slice(-4)})`;
      db.prepare(
        "INSERT INTO users (id, phone, name, role, department_id, is_suspended, city, created_at) VALUES (?, ?, ?, ?, NULL, 0, 'New Delhi', ?)"
      ).run(newId, phone, newName, assignedRole, new Date().toISOString());
      user = {
        id: newId,
        phone,
        name: newName,
        role: assignedRole,
        department_id: null,
        is_suspended: 0,
        city: "New Delhi",
      };
    } else {
      if (isSuperAdminPhone && user.role !== "admin") {
        db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
        user = { ...user, role: "admin" };
      }
      const isGenericName =
        user.name === "Super Administrator" ||
        user.name === "Authorized Officer" ||
        user.name.startsWith("Citizen (");
      if (
        rawName.length >= 2 &&
        user.name !== rawName &&
        (user.role === "citizen" || isGenericName)
      ) {
        db.prepare("UPDATE users SET name = ? WHERE id = ?").run(rawName, user.id);
        user = { ...user, name: rawName };
      }
    }

    setSessionCookie(req, res, user.id);
    res.json({
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        departmentId: user.department_id,
        city: user.city || "New Delhi",
      },
    });
  }
);

app.post("/api/auth/logout", (req: Request, res: Response) => {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `cl_session=; Path=/; HttpOnly; Max-Age=0; ${
      isHttps ? "Secure; SameSite=None; Partitioned" : "SameSite=Lax"
    }`
  );
  res.json({ ok: true });
});

app.get("/api/auth/me", (req: Request, res: Response) => {
  const user = getAuthenticatedUser(req);
  res.json({ user });
});

// ============================================================================
// AI Vision Analysis (Sync + SSE Streamed Progress)
// ============================================================================

app.post(
  "/api/analyze-issue",
  rateLimit("analyze", 20, 60_000),
  async (req: Request, res: Response) => {
    try {
      const { imageBase64, mimeType, sampleImagePath, address, notes } =
        req.body ?? {};
      const resolved = resolveBase64FromInput({
        imageBase64,
        mimeType,
        samplePath: sampleImagePath,
      });
      if (!resolved) {
        res.status(400).json({
          error: { code: "NO_IMAGE", message: "Provide an image file or sample capture." },
        });
        return;
      }
      const analysis = await analyzeCivicPhoto({
        base64Data: resolved.base64,
        mimeType: resolved.mimeType,
        address: String(address || "Ward 7 - Central Delhi"),
        notes: String(notes || ""),
      });
      const sla = SLA_ROUTING_TABLE[analysis.issueType];
      res.json({
        ...analysis,
        departmentId: sla.departmentId,
        departmentName: sla.departmentName,
        slaHours: sla.slaHours,
      });
    } catch (err) {
      res.status(500).json({
        error: {
          code: "VISION_FAILED",
          message: err instanceof Error ? err.message : "Vision inspection failed.",
        },
      });
    }
  }
);

app.post(
  "/api/analyze-issue/stream",
  rateLimit("analyze-stream", 20, 60_000),
  async (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    const emit = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const { imageBase64, mimeType, sampleImagePath, address, notes, lat, lng } =
        req.body ?? {};

      emit("progress", { step: "uploading", label: "Sanitizing image & stripping EXIF metadata" });
      const resolved = resolveBase64FromInput({
        imageBase64,
        mimeType,
        samplePath: sampleImagePath,
      });
      if (!resolved) {
        emit("error", { message: "No image provided for vision analysis." });
        res.end();
        return;
      }

      emit("progress", { step: "scanning", label: "Running neural hazard & sensitive-site scan" });
      const analysis = await analyzeCivicPhoto({
        base64Data: resolved.base64,
        mimeType: resolved.mimeType,
        address: String(address || "Ward 7 - Central Delhi"),
        notes: String(notes || ""),
      });

      emit("progress", { step: "spatial_check", label: "Checking 50m spatial deduplication radius" });
      let nearbyMatch: { id: string; code: string; address: string; distanceMeters: number } | null = null;
      if (typeof lat === "number" && typeof lng === "number") {
        const openRows = db
          .prepare(
            "SELECT id, code, address, lat, lng, issue_type FROM tickets WHERE status != 'citizen_verified'"
          )
          .all() as Array<{
          id: string;
          code: string;
          address: string;
          lat: number;
          lng: number;
          issue_type: string;
        }>;
        for (const r of openRows) {
          if (r.issue_type === analysis.issueType) {
            const dist = haversineDistanceMeters(lat, lng, r.lat, r.lng);
            if (dist <= CONFIG.mergeRadiusMeters) {
              nearbyMatch = {
                id: r.id,
                code: r.code,
                address: r.address,
                distanceMeters: Math.round(dist),
              };
              break;
            }
          }
        }
      }

      const sla = SLA_ROUTING_TABLE[analysis.issueType];
      emit("result", {
        ...analysis,
        departmentId: sla.departmentId,
        departmentName: sla.departmentName,
        slaHours: sla.slaHours,
        nearbyMatch,
      });
      res.end();
    } catch (err) {
      emit("error", {
        message: err instanceof Error ? err.message : "Streamed analysis failed.",
      });
      res.end();
    }
  }
);

// ============================================================================
// Tickets CRUD, 50m Haversine Merge, Lifecycle, Verification, Escalation
// ============================================================================

app.get("/api/tickets", (req: Request, res: Response) => {
  const type = String(req.query.type || "").trim();
  const status = String(req.query.status || "").trim();
  const departmentId = String(req.query.departmentId || "").trim();
  const city = String(req.query.city || "").trim().toLowerCase();
  const severityMin = Number(req.query.severityMin || 0);
  const search = String(req.query.search || "").trim().toLowerCase();
  const mine = req.query.mine === "true";
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
  const currentUser = getAuthenticatedUser(req);

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (type && type !== "all") {
    clauses.push("issue_type = ?");
    params.push(type);
  }
  if (status && status !== "all") {
    clauses.push("status = ?");
    params.push(status);
  }
  if (departmentId && departmentId !== "all") {
    clauses.push("department_id = ?");
    params.push(departmentId);
  }
  if (city && city !== "all") {
    clauses.push("(LOWER(city) LIKE ? OR LOWER(ward) LIKE ? OR LOWER(address) LIKE ?)");
    const cityPat = `%${city}%`;
    params.push(cityPat, cityPat, cityPat);
  }
  if (severityMin > 0) {
    clauses.push("severity >= ?");
    params.push(severityMin);
  }
  if (mine && currentUser) {
    clauses.push("reporter_id = ?");
    params.push(currentUser.id);
  }
  if (search) {
    clauses.push(
      "(LOWER(code) LIKE ? OR LOWER(title) LIKE ? OR LOWER(address) LIKE ? OR LOWER(short_description) LIKE ? OR LOWER(city) LIKE ?)"
    );
    const pat = `%${search}%`;
    params.push(pat, pat, pat, pat, pat);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(`SELECT * FROM tickets ${whereSql}`)
    .all(...params) as Array<Record<string, unknown>>;

  const formatted = rows.map(formatTicketRow);
  const sortMode = String(req.query.sort || "priority");
  if (sortMode === "newest") {
    formatted.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } else {
    formatted.sort(
      (a, b) =>
        b.priorityScore - a.priorityScore ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  }

  const total = formatted.length;
  const start = (page - 1) * limit;
  const items = formatted.slice(start, start + limit);

  res.json({
    items,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
});

app.get("/api/tickets/:id", (req: Request, res: Response) => {
  const idOrCode = String(req.params.id);
  const row = db
    .prepare("SELECT * FROM tickets WHERE id = ? OR code = ?")
    .get(idOrCode, idOrCode) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Ticket not found." } });
    return;
  }

  const ticket = formatTicketRow(row);
  const reports = db
    .prepare(
      "SELECT id, reporter_id, reporter_phone, note, photo_url, lat, lng, created_at FROM ticket_reports WHERE ticket_id = ? ORDER BY created_at DESC"
    )
    .all(ticket.id) as Array<Record<string, unknown>>;

  const photos = db
    .prepare(
      "SELECT id, kind, url, uploaded_by, created_at FROM photos WHERE ticket_id = ? ORDER BY created_at ASC"
    )
    .all(ticket.id) as Array<Record<string, unknown>>;

  const events = db
    .prepare(
      "SELECT id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at FROM status_events WHERE ticket_id = ? ORDER BY created_at ASC"
    )
    .all(ticket.id) as Array<Record<string, unknown>>;

  res.json({
    ticket,
    reports: reports.map((r) => ({
      id: String(r.id),
      reporterId: String(r.reporter_id),
      reporterPhoneMasked: String(r.reporter_phone).replace(/.(?=.{4})/g, "*"),
      note: String(r.note),
      photoUrl: String(r.photo_url),
      lat: Number(r.lat),
      lng: Number(r.lng),
      createdAt: String(r.created_at),
    })),
    photos: photos.map((p) => ({
      id: String(p.id),
      kind: String(p.kind),
      url: String(p.url),
      uploadedBy: String(p.uploaded_by),
      createdAt: String(p.created_at),
    })),
    events: events.map((e) => ({
      id: String(e.id),
      fromStatus: e.from_status ? String(e.from_status) : null,
      toStatus: String(e.to_status),
      actorId: String(e.actor_id),
      actorLabel: String(e.actor_label),
      note: String(e.note),
      auditHash: String(e.audit_hash),
      createdAt: String(e.created_at),
    })),
  });
});

async function createOrMergeTicketCore(params: {
  user: AuthUser;
  issueType: IssueType;
  title: string;
  shortDescription: string;
  complaintDraft: string;
  aiReason: string;
  severity: number;
  confidence: number;
  sensitiveSiteVisible: boolean;
  lat: number;
  lng: number;
  address: string;
  ward?: string;
  city?: string;
  photoUrl: string;
}) {
  const nowIso = new Date().toISOString();
  const openSameType = db
    .prepare(
      "SELECT * FROM tickets WHERE issue_type = ? AND status != 'citizen_verified'"
    )
    .all(params.issueType) as Array<Record<string, unknown>>;

  for (const existing of openSameType) {
    const dist = haversineDistanceMeters(
      params.lat,
      params.lng,
      Number(existing.lat),
      Number(existing.lng)
    );
    if (dist <= CONFIG.mergeRadiusMeters) {
      const ticketId = String(existing.id);
      const newReportsCount = Number(existing.reports_count) + 1;
      const newSeverity = Math.max(Number(existing.severity), params.severity);
      const newSensitive =
        Boolean(existing.sensitive_site_visible) || params.sensitiveSiteVisible;
      const isOverdue = computeIsOverdue({
        deadline_at: String(existing.deadline_at),
        status: String(existing.status),
      });
      const newPriority = computePriorityScore({
        severity: newSeverity,
        reportsCount: newReportsCount,
        sensitiveSiteVisible: newSensitive,
        isOverdue,
      });

      db.prepare(
        `UPDATE tickets
         SET reports_count = ?, severity = ?, sensitive_site_visible = ?, priority_score = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        newReportsCount,
        newSeverity,
        newSensitive ? 1 : 0,
        newPriority,
        nowIso,
        ticketId
      );

      db.prepare(
        `INSERT INTO ticket_reports (id, ticket_id, reporter_id, reporter_phone, note, photo_url, lat, lng, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `rep-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        ticketId,
        params.user.id,
        params.user.phone,
        params.shortDescription,
        params.photoUrl,
        params.lat,
        params.lng,
        nowIso
      );

      db.prepare(
        `INSERT INTO photos (id, ticket_id, kind, url, uploaded_by, created_at)
         VALUES (?, ?, 'merge', ?, ?, ?)`
      ).run(
        `pho-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        ticketId,
        params.photoUrl,
        params.user.id,
        nowIso
      );

      const hash =
        "0x" +
        crypto
          .createHash("sha256")
          .update(`${ticketId}:merge:${nowIso}`)
          .digest("hex")
          .slice(0, 12);
      db.prepare(
        `INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `evt-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        ticketId,
        String(existing.status),
        String(existing.status),
        params.user.id,
        params.user.name,
        `Merged duplicate report within ${Math.round(dist)}m radius (reports: ${newReportsCount}, priority: ${newPriority}).`,
        hash,
        nowIso
      );

      dispatchNotification({
        userId: String(existing.reporter_id),
        ticketId,
        title: `Duplicate Merged into ${String(existing.code)}`,
        message: `A neighbor submitted a corroborating report ${Math.round(dist)}m away. Priority boosted to ${newPriority}.`,
      });

      const updated = db
        .prepare("SELECT * FROM tickets WHERE id = ?")
        .get(ticketId) as Record<string, unknown>;
      return { merged: true, distanceMeters: Math.round(dist), ticket: formatTicketRow(updated) };
    }
  }

  // Create new master ticket
  const sla = SLA_ROUTING_TABLE[params.issueType];
  const code = `CL-${crypto.randomInt(8100, 9999)}`;
  const id = `tkt-${code.toLowerCase()}-${crypto.randomBytes(3).toString("hex")}`;
  const deadlineAt = new Date(Date.now() + sla.slaHours * 3600_000).toISOString();
  const priority = computePriorityScore({
    severity: params.severity,
    reportsCount: 1,
    sensitiveSiteVisible: params.sensitiveSiteVisible,
    isOverdue: false,
  });
  const wardVal = (params.ward || "Ward 7 - Central Delhi").slice(0, 100);
  const cityVal = (params.city || "New Delhi").slice(0, 80);

  db.prepare(
    `INSERT INTO tickets (
      id, code, ward, city, issue_type, title, short_description, complaint_draft, ai_reason,
      severity, confidence, sensitive_site_visible, status, department_id,
      assigned_officer_id, reporter_id, lat, lng, address, reports_count,
      priority_score, escalation_level, reopen_count, before_photo_url, after_photo_url,
      deadline_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, NULL, ?, ?, ?, ?, 1, ?, 0, 0, ?, NULL, ?, ?, ?)`
  ).run(
    id,
    code,
    wardVal,
    cityVal,
    params.issueType,
    params.title,
    params.shortDescription,
    params.complaintDraft,
    params.aiReason,
    params.severity,
    params.confidence,
    params.sensitiveSiteVisible ? 1 : 0,
    sla.departmentId,
    params.user.id,
    params.lat,
    params.lng,
    params.address,
    priority,
    params.photoUrl,
    deadlineAt,
    nowIso,
    nowIso
  );

  db.prepare(
    `INSERT INTO ticket_reports (id, ticket_id, reporter_id, reporter_phone, note, photo_url, lat, lng, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `rep-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    id,
    params.user.id,
    params.user.phone,
    params.shortDescription,
    params.photoUrl,
    params.lat,
    params.lng,
    nowIso
  );

  db.prepare(
    `INSERT INTO photos (id, ticket_id, kind, url, uploaded_by, created_at)
     VALUES (?, ?, 'before', ?, ?, ?)`
  ).run(
    `pho-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    id,
    params.photoUrl,
    params.user.id,
    nowIso
  );

  const hash =
    "0x" +
    crypto
      .createHash("sha256")
      .update(`${id}:submitted:${nowIso}`)
      .digest("hex")
      .slice(0, 12);
  db.prepare(
    `INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
     VALUES (?, ?, NULL, 'submitted', ?, ?, ?, ?, ?)`
  ).run(
    `evt-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    id,
    params.user.id,
    params.user.name,
    `Report submitted and routed to ${sla.departmentName} (${sla.slaHours}h SLA).`,
    hash,
    nowIso
  );

  dispatchNotification({
    userId: params.user.id,
    ticketId: id,
    title: `Ticket ${code} Submitted`,
    message: `Routed to ${sla.departmentName} with ${sla.slaHours}h SLA deadline.`,
  });

  const created = db
    .prepare("SELECT * FROM tickets WHERE id = ?")
    .get(id) as Record<string, unknown>;
  return { merged: false, distanceMeters: null, ticket: formatTicketRow(created) };
}

app.post("/api/tickets", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as Request & { user: AuthUser }).user;
    const body = req.body ?? {};
    const issueType = (body.issueType || "other") as IssueType;
    if (!SLA_ROUTING_TABLE[issueType]) {
      res.status(400).json({
        error: { code: "INVALID_TYPE", message: "Unsupported civic issue type." },
      });
      return;
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({
        error: { code: "INVALID_COORDS", message: "Valid GPS latitude and longitude are required." },
      });
      return;
    }

    const title = String(body.title || "Civic Hazard Report").trim().slice(0, 120);
    const shortDescription = String(
      body.shortDescription || "Field reported civic issue."
    )
      .trim()
      .slice(0, 500);
    const address = String(body.address || "Ward 7 - Central Delhi").trim().slice(0, 180);
    if (title.length < 2 || address.length < 2) {
      res.status(400).json({
        error: { code: "INVALID_DETAILS", message: "Title and street location are required." },
      });
      return;
    }

    let photoUrl = String(body.existingPhotoUrl || "").trim();
    if (typeof body.photoBase64 === "string" && body.photoBase64.trim().length > 20) {
      const saved = await storageProvider.savePhoto({
        base64Data: body.photoBase64,
        mimeType: String(body.mimeType || "image/jpeg"),
        prefix: "before",
      });
      photoUrl = saved.url;
    } else if (!photoUrl) {
      photoUrl = "/src/assets/images/pothole_ar_scan_1796059174388.jpg";
    }

    const safeSeverity = Number.isFinite(Number(body.severity))
      ? Math.max(1, Math.min(5, Math.round(Number(body.severity))))
      : 3;
    const safeConfidence = Number.isFinite(Number(body.confidence))
      ? Math.max(0, Math.min(100, Math.round(Number(body.confidence))))
      : 85;

    const result = await createOrMergeTicketCore({
      user,
      issueType,
      title,
      shortDescription,
      complaintDraft: String(body.complaintDraft || shortDescription).slice(0, 1200),
      aiReason: String(body.aiReason || "Citizen submission recorded.").slice(0, 300),
      severity: safeSeverity,
      confidence: safeConfidence,
      sensitiveSiteVisible: Boolean(body.sensitiveSiteVisible),
      lat,
      lng,
      address,
      ward: String(body.ward || "").trim() || undefined,
      city: String(body.city || "").trim() || undefined,
      photoUrl,
    });

    res.status(result.merged ? 200 : 201).json(result);
  } catch (err) {
    res.status(400).json({
      error: {
        code: "CREATE_TICKET_FAILED",
        message: err instanceof Error ? err.message : "Could not submit ticket.",
      },
    });
  }
});

app.patch(
  "/api/tickets/:id/assign",
  requireRoles("officer", "senior_officer", "admin"),
  (req: Request, res: Response) => {
    const user = (req as Request & { user: AuthUser }).user;
    const row = db
      .prepare("SELECT * FROM tickets WHERE id = ? OR code = ?")
      .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Ticket not found." } });
      return;
    }

    const officerId = String(req.body?.officerId || user.id);
    const officer = db
      .prepare("SELECT id, name FROM users WHERE id = ? AND role IN ('officer','senior_officer','admin')")
      .get(officerId) as { id: string; name: string } | undefined;
    if (!officer) {
      res.status(400).json({
        error: { code: "INVALID_OFFICER", message: "Assigned user must be a valid officer." },
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const prevStatus = String(row.status);
    const nextStatus: TicketLifecycleStatus =
      prevStatus === "submitted" || prevStatus === "reopened"
        ? "assigned"
        : (prevStatus as TicketLifecycleStatus);

    db.prepare(
      "UPDATE tickets SET assigned_officer_id = ?, status = ?, updated_at = ? WHERE id = ?"
    ).run(officer.id, nextStatus, nowIso, String(row.id));

    const hash =
      "0x" +
      crypto
        .createHash("sha256")
        .update(`${row.id}:assign:${officer.id}:${nowIso}`)
        .digest("hex")
        .slice(0, 12);
    db.prepare(
      `INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `evt-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
      String(row.id),
      prevStatus,
      nextStatus,
      user.id,
      user.name,
      `Assigned to ${officer.name}.`,
      hash,
      nowIso
    );

    dispatchNotification({
      userId: String(row.reporter_id),
      ticketId: String(row.id),
      title: `${String(row.code)} Assigned`,
      message: `${officer.name} has been assigned to your report.`,
    });

    const updated = db
      .prepare("SELECT * FROM tickets WHERE id = ?")
      .get(String(row.id)) as Record<string, unknown>;
    res.json({ ticket: formatTicketRow(updated) });
  }
);

app.patch("/api/tickets/:id/status", requireAuth, (req: Request, res: Response) => {
  const user = (req as Request & { user: AuthUser }).user;
  const row = db
    .prepare("SELECT * FROM tickets WHERE id = ? OR code = ?")
    .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Ticket not found." } });
    return;
  }

  const nextStatus = String(req.body?.status || "") as TicketLifecycleStatus;
  const currentStatus = String(row.status) as TicketLifecycleStatus;
  const allowed = VALID_LIFECYCLE_TRANSITIONS[currentStatus] || [];

  if (!allowed.includes(nextStatus)) {
    res.status(400).json({
      error: {
        code: "INVALID_TRANSITION",
        message: `Cannot transition ticket from '${currentStatus}' to '${nextStatus}'.`,
      },
    });
    return;
  }

  // Ownership & role authorization checks
  const isStaff = ["officer", "senior_officer", "admin"].includes(user.role);
  const isOwner =
    String(row.reporter_id) === user.id ||
    Boolean(
      db
        .prepare("SELECT 1 FROM ticket_reports WHERE ticket_id = ? AND reporter_id = ?")
        .get(String(row.id), user.id)
    );

  if (nextStatus === "citizen_verified" || nextStatus === "reopened") {
    if (!isOwner && user.role !== "admin") {
      res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Only the reporting citizen (or an admin) can confirm or reopen this repair.",
        },
      });
      return;
    }
  } else if (!isStaff) {
    res.status(403).json({
      error: {
        code: "FORBIDDEN",
        message: "Only municipal officers can advance operational work statuses.",
      },
    });
    return;
  }

  const nowIso = new Date().toISOString();
  let deadlineAt = String(row.deadline_at);
  let reopenCount = Number(row.reopen_count);
  let escalationLevel = Number(row.escalation_level);
  let verifiedAt = row.verified_at ? String(row.verified_at) : null;

  if (nextStatus === "reopened") {
    const sla = SLA_ROUTING_TABLE[String(row.issue_type) as IssueType] || SLA_ROUTING_TABLE.other;
    deadlineAt = new Date(Date.now() + sla.slaHours * 3600_000).toISOString();
    reopenCount += 1;
    escalationLevel = 0;
    verifiedAt = null;
  } else if (nextStatus === "citizen_verified") {
    verifiedAt = nowIso;
  }

  const isOverdue = computeIsOverdue({ deadline_at: deadlineAt, status: nextStatus });
  const priority = computePriorityScore({
    severity: Number(row.severity),
    reportsCount: Number(row.reports_count),
    sensitiveSiteVisible: Boolean(row.sensitive_site_visible),
    isOverdue,
  });

  db.prepare(
    `UPDATE tickets
     SET status = ?, deadline_at = ?, reopen_count = ?, escalation_level = ?, verified_at = ?, priority_score = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextStatus,
    deadlineAt,
    reopenCount,
    escalationLevel,
    verifiedAt,
    priority,
    nowIso,
    String(row.id)
  );

  const note = String(
    req.body?.note || `Lifecycle status updated from ${currentStatus} to ${nextStatus}.`
  );
  const hash =
    "0x" +
    crypto
      .createHash("sha256")
      .update(`${row.id}:${currentStatus}->${nextStatus}:${nowIso}`)
      .digest("hex")
      .slice(0, 12);
  db.prepare(
    `INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `evt-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    String(row.id),
    currentStatus,
    nextStatus,
    user.id,
    user.name,
    note,
    hash,
    nowIso
  );

  dispatchNotification({
    userId: String(row.reporter_id),
    ticketId: String(row.id),
    title: `${String(row.code)} -> ${nextStatus.replace("_", " ")}`,
    message: note,
  });

  const updated = db
    .prepare("SELECT * FROM tickets WHERE id = ?")
    .get(String(row.id)) as Record<string, unknown>;
  res.json({ ticket: formatTicketRow(updated) });
});

app.post(
  "/api/tickets/:id/after-photo",
  requireRoles("officer", "senior_officer", "admin"),
  async (req: Request, res: Response) => {
    try {
      const user = (req as Request & { user: AuthUser }).user;
      const row = db
        .prepare("SELECT * FROM tickets WHERE id = ? OR code = ?")
        .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;

      if (!row) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Ticket not found." } });
        return;
      }

      const { photoBase64, mimeType, sampleImagePath } = req.body ?? {};
      const afterResolved = resolveBase64FromInput({
        imageBase64: photoBase64,
        mimeType,
        samplePath: sampleImagePath,
      });
      if (!afterResolved) {
        res.status(400).json({
          error: { code: "NO_PHOTO", message: "After-repair photo is required." },
        });
        return;
      }

      let afterUrl = String(sampleImagePath || "");
      if (photoBase64) {
        const saved = await storageProvider.savePhoto({
          base64Data: String(photoBase64),
          mimeType: String(mimeType || "image/jpeg"),
          prefix: "after",
        });
        afterUrl = saved.url;
      }

      const beforeResolved = resolveBase64FromInput({
        samplePath: String(row.before_photo_url),
      });

      const verdict = beforeResolved
        ? await compareBeforeAfterPhotos({
            beforeBase64: beforeResolved.base64,
            beforeMime: beforeResolved.mimeType,
            afterBase64: afterResolved.base64,
            afterMime: afterResolved.mimeType,
            ticketTitle: String(row.title),
            address: String(row.address),
          })
        : {
            samePlace: true,
            isRepaired: true,
            confidence: 0,
            reason: "Initial photo unavailable on disk; queued for citizen verification.",
            degraded: true,
          };

      const nowIso = new Date().toISOString();
      const prevStatus = String(row.status);
      // Never auto-close on AI alone: transition to 'fixed' awaiting citizen confirmation
      db.prepare(
        `UPDATE tickets
         SET status = 'fixed', after_photo_url = ?, ai_verify_same_place = ?, ai_verify_repaired = ?, ai_verify_confidence = ?, ai_verify_reason = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        afterUrl,
        verdict.samePlace ? 1 : 0,
        verdict.isRepaired ? 1 : 0,
        verdict.confidence,
        verdict.reason,
        nowIso,
        String(row.id)
      );

      db.prepare(
        `INSERT INTO photos (id, ticket_id, kind, url, uploaded_by, created_at)
         VALUES (?, ?, 'after', ?, ?, ?)`
      ).run(
        `pho-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        String(row.id),
        afterUrl,
        user.id,
        nowIso
      );

      const hash =
        "0x" +
        crypto
          .createHash("sha256")
          .update(`${row.id}:after:${nowIso}`)
          .digest("hex")
          .slice(0, 12);
      db.prepare(
        `INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
         VALUES (?, ?, ?, 'fixed', ?, ?, ?, ?, ?)`
      ).run(
        `evt-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        String(row.id),
        prevStatus,
        user.id,
        user.name,
        `Uploaded after-repair photo. AI comparison: ${verdict.reason} Awaiting citizen confirm/reopen.`,
        hash,
        nowIso
      );

      dispatchNotification({
        userId: String(row.reporter_id),
        ticketId: String(row.id),
        title: `Repair Ready to Verify (${String(row.code)})`,
        message: `Officer uploaded after-repair proof. Please confirm or reopen in Verification Studio.`,
      });

      const updated = db
        .prepare("SELECT * FROM tickets WHERE id = ?")
        .get(String(row.id)) as Record<string, unknown>;
      res.json({ ticket: formatTicketRow(updated), verdict });
    } catch (err) {
      res.status(400).json({
        error: {
          code: "AFTER_PHOTO_FAILED",
          message: err instanceof Error ? err.message : "Failed to process after photo.",
        },
      });
    }
  }
);

app.post("/api/tickets/:id/verify", requireAuth, (req: Request, res: Response) => {
  const user = (req as Request & { user: AuthUser }).user;
  const row = db
    .prepare("SELECT * FROM tickets WHERE id = ? OR code = ?")
    .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Ticket not found." } });
    return;
  }

  const isOwner =
    String(row.reporter_id) === user.id ||
    Boolean(
      db
        .prepare("SELECT 1 FROM ticket_reports WHERE ticket_id = ? AND reporter_id = ?")
        .get(String(row.id), user.id)
    );

  if (!isOwner && user.role !== "admin") {
    res.status(403).json({
      error: {
        code: "FORBIDDEN",
        message: "Only the reporting citizen (or an admin) may confirm or reopen this repair.",
      },
    });
    return;
  }

  const decision = String(req.body?.decision || "");
  if (decision !== "confirm" && decision !== "reopen") {
    res.status(400).json({
      error: { code: "INVALID_DECISION", message: "Decision must be 'confirm' or 'reopen'." },
    });
    return;
  }

  const currentStatus = String(row.status) as TicketLifecycleStatus;
  if (currentStatus !== "fixed" && decision === "confirm") {
    res.status(400).json({
      error: {
        code: "NOT_READY",
        message: "Ticket must have an uploaded after-repair photo ('fixed' status) before confirmation.",
      },
    });
    return;
  }

  const nextStatus: TicketLifecycleStatus =
    decision === "confirm" ? "citizen_verified" : "reopened";
  const nowIso = new Date().toISOString();
  const sla = SLA_ROUTING_TABLE[String(row.issue_type) as IssueType] || SLA_ROUTING_TABLE.other;
  const deadlineAt =
    nextStatus === "reopened"
      ? new Date(Date.now() + sla.slaHours * 3600_000).toISOString()
      : String(row.deadline_at);
  const reopenCount =
    nextStatus === "reopened" ? Number(row.reopen_count) + 1 : Number(row.reopen_count);
  const escalationLevel = nextStatus === "reopened" ? 0 : Number(row.escalation_level);
  const verifiedAt = nextStatus === "citizen_verified" ? nowIso : null;

  const isOverdue = computeIsOverdue({ deadline_at: deadlineAt, status: nextStatus });
  const priority = computePriorityScore({
    severity: Number(row.severity),
    reportsCount: Number(row.reports_count),
    sensitiveSiteVisible: Boolean(row.sensitive_site_visible),
    isOverdue,
  });

  db.prepare(
    `UPDATE tickets
     SET status = ?, deadline_at = ?, reopen_count = ?, escalation_level = ?, verified_at = ?, priority_score = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextStatus,
    deadlineAt,
    reopenCount,
    escalationLevel,
    verifiedAt,
    priority,
    nowIso,
    String(row.id)
  );

  const note =
    nextStatus === "citizen_verified"
      ? String(req.body?.note || "Citizen confirmed physical repair completion.")
      : String(req.body?.note || "Citizen reopened ticket due to incomplete repair; SLA deadline reset.");
  const hash =
    "0x" +
    crypto
      .createHash("sha256")
      .update(`${row.id}:${nextStatus}:${nowIso}`)
      .digest("hex")
      .slice(0, 12);
  db.prepare(
    `INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `evt-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    String(row.id),
    currentStatus,
    nextStatus,
    user.id,
    user.name,
    note,
    hash,
    nowIso
  );

  if (row.assigned_officer_id) {
    dispatchNotification({
      userId: String(row.assigned_officer_id),
      ticketId: String(row.id),
      title: `${String(row.code)} ${nextStatus === "citizen_verified" ? "Verified" : "Reopened"}`,
      message: note,
    });
  }

  const updated = db
    .prepare("SELECT * FROM tickets WHERE id = ?")
    .get(String(row.id)) as Record<string, unknown>;
  res.json({ ticket: formatTicketRow(updated) });
});

// ============================================================================
// Escalation Engine (1 -> 2 -> 3)
// ============================================================================

export function runEscalationSweep(actorLabel = "Escalation Scheduler"): {
  escalatedCount: number;
  escalatedCodes: string[];
} {
  const openRows = db
    .prepare(
      "SELECT * FROM tickets WHERE status NOT IN ('fixed','citizen_verified') AND escalation_level < 3"
    )
    .all() as Array<Record<string, unknown>>;

  const now = Date.now();
  const escalatedCodes: string[] = [];

  for (const row of openRows) {
    const deadlineMs = Date.parse(String(row.deadline_at));
    if (deadlineMs >= now) continue;

    const currentLevel = Number(row.escalation_level);
    const nextLevel = Math.min(3, currentLevel + 1);
    const nowIso = new Date().toISOString();
    const priority = computePriorityScore({
      severity: Number(row.severity),
      reportsCount: Number(row.reports_count),
      sensitiveSiteVisible: Boolean(row.sensitive_site_visible),
      isOverdue: true,
    });

    db.prepare(
      `UPDATE tickets
       SET escalation_level = ?, priority_score = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextLevel, priority, nowIso, String(row.id));

    const hash =
      "0x" +
      crypto
        .createHash("sha256")
        .update(`${row.id}:esc-L${nextLevel}:${nowIso}`)
        .digest("hex")
        .slice(0, 12);
    db.prepare(
      `INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
       VALUES (?, ?, ?, ?, 'system-escalation', ?, ?, ?, ?)`
    ).run(
      `evt-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
      String(row.id),
      String(row.status),
      String(row.status),
      actorLabel,
      `Overdue SLA escalation Level ${currentLevel} -> Level ${nextLevel}${nextLevel === 3 ? " (Routed to Senior Officers)" : ""}.`,
      hash,
      nowIso
    );

    dispatchNotification({
      userId: nextLevel >= 2 ? "usr-sen-1" : String(row.assigned_officer_id || "usr-off-1"),
      ticketId: String(row.id),
      title: `Escalation L${nextLevel}: ${String(row.code)}`,
      message: `${String(row.title)} at ${String(row.address)} is overdue and escalated to Level ${nextLevel}.`,
    });

    escalatedCodes.push(String(row.code));
  }

  return { escalatedCount: escalatedCodes.length, escalatedCodes };
}

app.post(
  "/api/tickets/escalate-run",
  requireRoles("officer", "senior_officer", "admin"),
  (req: Request, res: Response) => {
    const user = (req as Request & { user: AuthUser }).user;
    const result = runEscalationSweep(user.name);
    res.json(result);
  }
);

// Periodic escalation check every 5 minutes (disabled on serverless functions)
if (!process.env.VERCEL) {
  setInterval(() => {
    runEscalationSweep("Periodic Escalation Beat");
  }, 5 * 60_000).unref();
}

// ============================================================================
// Public Department Scoreboard & Authority Analytics
// ============================================================================

app.get("/api/scoreboard", (_req: Request, res: Response) => {
  const departments = db.prepare("SELECT * FROM departments").all() as Array<{
    id: string;
    name: string;
    ward: string;
    sla_target_hours: number;
  }>;

  const allTickets = db
    .prepare("SELECT * FROM tickets")
    .all() as Array<Record<string, unknown>>;

  const scores = departments.map((d) => {
    const dt = allTickets.filter((t) => String(t.department_id) === d.id);
    const total = dt.length || 1;
    const verified = dt.filter((t) => t.status === "citizen_verified");
    const fixedOrVerified = dt.filter(
      (t) => t.status === "citizen_verified" || t.status === "fixed"
    );
    const overdue = dt.filter((t) =>
      computeIsOverdue({
        deadline_at: String(t.deadline_at),
        status: String(t.status),
      })
    ).length;
    const reopened = dt.filter((t) => Number(t.reopen_count) > 0).length;

    const durations = verified
      .map((t) => {
        const start = Date.parse(String(t.created_at));
        const end = Date.parse(String(t.verified_at || t.updated_at));
        return Math.max(0.5, (end - start) / 3600_000);
      })
      .sort((a, b) => a - b);

    const medianHours =
      durations.length > 0
        ? Number(durations[Math.floor(durations.length / 2)].toFixed(1))
        : d.sla_target_hours;

    const verifiedFixRate = Math.round((verified.length / total) * 1000) / 10;
    const reopenRate = Math.round((reopened / total) * 1000) / 10;
    const compositeScore = Math.max(
      0,
      Math.min(
        100,
        Number(
          (
            verifiedFixRate * 0.6 +
            Math.max(0, 100 - medianHours * 3) * 0.25 +
            Math.max(0, 100 - overdue * 10 - reopenRate * 2) * 0.15
          ).toFixed(1)
        )
      )
    );

    return {
      departmentId: d.id,
      departmentName: d.name,
      ward: d.ward,
      slaTargetHours: d.sla_target_hours,
      totalTickets: dt.length,
      verifiedCount: verified.length,
      resolvedOrFixedCount: fixedOrVerified.length,
      verifiedFixRate,
      medianHoursToFix: medianHours,
      overdueCount: overdue,
      reopenRate,
      compositeScore,
    };
  });

  scores.sort((a, b) => b.compositeScore - a.compositeScore);
  res.json({
    ward: "Ward 7 - Central Delhi",
    departments: scores.map((s, idx) => ({ rank: idx + 1, ...s })),
  });
});

app.get("/api/analytics", (_req: Request, res: Response) => {
  const allTickets = db
    .prepare("SELECT * FROM tickets")
    .all() as Array<Record<string, unknown>>;
  const formatted = allTickets.map(formatTicketRow);

  const byStatus = [
    "submitted",
    "assigned",
    "in_progress",
    "fixed",
    "citizen_verified",
    "reopened",
  ].map((st) => ({
    status: st.replace("_", " "),
    count: formatted.filter((t) => t.status === st).length,
  }));

  const byType = [
    "pothole",
    "drain",
    "streetlight",
    "water_leak",
    "garbage",
    "other",
  ].map((tp) => ({
    type: tp.replace("_", " "),
    count: formatted.filter((t) => t.issueType === tp).length,
  }));

  const officers = db
    .prepare("SELECT id, name, phone, role, department_id FROM users WHERE role IN ('officer','senior_officer')")
    .all() as Array<{
    id: string;
    name: string;
    phone: string;
    role: string;
    department_id: string | null;
  }>;

  res.json({
    totals: {
      totalTickets: formatted.length,
      totalReportsMerged: formatted.reduce((acc, t) => acc + t.reportsCount, 0),
      overdueCount: formatted.filter((t) => t.isOverdue).length,
      verifiedCount: formatted.filter((t) => t.status === "citizen_verified").length,
      awaitingCitizenCount: formatted.filter((t) => t.status === "fixed").length,
      escalatedCount: formatted.filter((t) => t.escalationLevel > 0).length,
    },
    byStatus,
    byType,
    officers: officers.map((o) => ({
      id: o.id,
      name: o.name,
      role: o.role,
      departmentId: o.department_id,
    })),
  });
});

// ============================================================================
// Super Admin Management API (Strictly protected by requireRoles('admin'))
// ============================================================================

app.get(
  "/api/admin/overview",
  requireRoles("admin"),
  (_req: Request, res: Response) => {
    const users = db
      .prepare("SELECT id, role, is_suspended FROM users")
      .all() as Array<{ id: string; role: string; is_suspended?: number }>;
    const departments = db
      .prepare("SELECT * FROM departments")
      .all() as Array<Record<string, unknown>>;
    const allTickets = db
      .prepare("SELECT * FROM tickets")
      .all() as Array<Record<string, unknown>>;
    const formatted = allTickets.map(formatTicketRow);

    const byPriority = (["critical", "high", "medium", "low"] as const).map(
      (level) => ({
        level,
        count: formatted.filter(
          (t) => derivePriorityLevel(t.priorityScore) === level
        ).length,
      })
    );

    const cityMap = new Map<string, number>();
    for (const t of formatted) {
      const cityName = t.city || "New Delhi";
      cityMap.set(cityName, (cityMap.get(cityName) || 0) + 1);
    }
    const byCity = Array.from(cityMap.entries()).map(([city, count]) => ({
      city,
      count,
    }));

    const auditLogs = db
      .prepare(
        "SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 30"
      )
      .all() as Array<Record<string, unknown>>;

    const recentEvents = db
      .prepare(
        "SELECT * FROM status_events ORDER BY created_at DESC LIMIT 20"
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      stats: {
        totalCitizens: users.filter((u) => u.role === "citizen").length,
        totalOfficers: users.filter(
          (u) => u.role === "officer" || u.role === "senior_officer"
        ).length,
        totalAdmins: users.filter((u) => u.role === "admin").length,
        suspendedUsers: users.filter((u) => u.is_suspended === 1).length,
        totalDepartments: departments.length,
        totalComplaints: formatted.length,
        pendingComplaints: formatted.filter(
          (t) => t.status !== "citizen_verified"
        ).length,
        resolvedComplaints: formatted.filter(
          (t) => t.status === "citizen_verified" || t.status === "fixed"
        ).length,
        highPriorityComplaints: formatted.filter(
          (t) => t.priorityScore >= 50 || t.severity >= 4
        ).length,
        overdueComplaints: formatted.filter((t) => t.isOverdue).length,
      },
      byPriority,
      byCity,
      auditLogs: auditLogs.map((l) => ({
        id: String(l.id),
        actorName: String(l.actor_name),
        actorPhoneMasked: String(l.actor_phone).replace(/.(?=.{4})/g, "*"),
        action: String(l.action),
        targetType: String(l.target_type),
        targetId: String(l.target_id),
        details: String(l.details),
        createdAt: String(l.created_at),
      })),
      recentEvents: recentEvents.map((e) => ({
        id: String(e.id),
        ticketId: String(e.ticket_id),
        toStatus: String(e.to_status),
        actorLabel: String(e.actor_label),
        note: String(e.note),
        createdAt: String(e.created_at),
      })),
    });
  }
);

app.get(
  "/api/admin/users",
  requireRoles("admin"),
  (_req: Request, res: Response) => {
    const rows = db
      .prepare(
        "SELECT id, phone, name, role, department_id, is_suspended, city, created_at FROM users ORDER BY created_at DESC"
      )
      .all() as Array<Record<string, unknown>>;

    const depts = db
      .prepare("SELECT id, name FROM departments")
      .all() as Array<{ id: string; name: string }>;
    const deptNames = new Map(depts.map((d) => [d.id, d.name]));

    const ticketRows = db
      .prepare("SELECT reporter_id, assigned_officer_id FROM tickets")
      .all() as Array<{ reporter_id: string; assigned_officer_id: string | null }>;

    res.json({
      users: rows.map((u) => ({
        id: String(u.id),
        phone: String(u.phone),
        name: String(u.name),
        role: String(u.role) as UserRole,
        departmentId: u.department_id ? String(u.department_id) : null,
        departmentName: u.department_id
          ? deptNames.get(String(u.department_id)) || null
          : null,
        isSuspended: Boolean(u.is_suspended),
        city: String(u.city || "New Delhi"),
        createdAt: String(u.created_at),
        ticketsReported: ticketRows.filter((t) => t.reporter_id === u.id).length,
        ticketsAssigned: ticketRows.filter((t) => t.assigned_officer_id === u.id)
          .length,
        isPrimarySuperAdmin: String(u.phone) === CONFIG.adminPhone,
      })),
    });
  }
);

app.post(
  "/api/admin/users/officer",
  requireRoles("admin"),
  (req: Request, res: Response) => {
    const actor = (req as Request & { user: AuthUser }).user;
    const phone = validateIndianPhone(String(req.body?.phone || "").trim());
    const name = String(req.body?.name || "")
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, 80);
    const role = String(req.body?.role || "officer") as UserRole;
    const departmentId = req.body?.departmentId
      ? String(req.body.departmentId).trim()
      : null;
    const city = String(req.body?.city || "New Delhi").trim().slice(0, 80);

    if (!phone) {
      res.status(400).json({
        error: {
          code: "INVALID_PHONE",
          message: "Provide a valid 10-digit Indian mobile number (+91).",
        },
      });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({
        error: { code: "INVALID_NAME", message: "Officer full name is required." },
      });
      return;
    }
    if (!["officer", "senior_officer", "admin"].includes(role)) {
      res.status(400).json({
        error: {
          code: "INVALID_ROLE",
          message: "Role must be officer, senior_officer, or admin.",
        },
      });
      return;
    }

    const existing = db
      .prepare("SELECT id FROM users WHERE phone = ?")
      .get(phone) as { id: string } | undefined;

    let userId: string;
    if (existing) {
      userId = existing.id;
      db.prepare(
        "UPDATE users SET name = ?, role = ?, department_id = ?, city = ?, is_suspended = 0 WHERE id = ?"
      ).run(name, role, departmentId, city, userId);
    } else {
      userId = `usr-off-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
      db.prepare(
        "INSERT INTO users (id, phone, name, role, department_id, is_suspended, city, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)"
      ).run(userId, phone, name, role, departmentId, city, new Date().toISOString());
    }

    logAdminAudit({
      actor,
      action: existing ? "PROMOTE_AUTHORIZE_USER" : "CREATE_AUTHORIZED_OFFICER",
      targetType: "user",
      targetId: userId,
      details: `Authorized ${name} (${phone}) as ${role}${departmentId ? ` in ${departmentId}` : ""}.`,
    });

    res.status(existing ? 200 : 201).json({
      user: {
        id: userId,
        phone,
        name,
        role,
        departmentId,
        city,
        isSuspended: false,
      },
    });
  }
);

app.patch(
  "/api/admin/users/:id",
  requireRoles("admin"),
  (req: Request, res: Response) => {
    const actor = (req as Request & { user: AuthUser }).user;
    const targetId = String(req.params.id);
    const row = db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(targetId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "User not found." } });
      return;
    }

    const targetPhone = String(row.phone);
    const nextRole = req.body?.role
      ? (String(req.body.role) as UserRole)
      : (String(row.role) as UserRole);
    if (!["citizen", "officer", "senior_officer", "admin"].includes(nextRole)) {
      res.status(400).json({ error: { code: "INVALID_ROLE", message: "Invalid role specified." } });
      return;
    }

    const nextSuspended =
      typeof req.body?.isSuspended === "boolean"
        ? req.body.isSuspended
        : Boolean(row.is_suspended);

    if (targetPhone === CONFIG.adminPhone && (nextRole !== "admin" || nextSuspended)) {
      res.status(400).json({
        error: {
          code: "PRIMARY_ADMIN_PROTECTED",
          message: "Primary Super Administrator cannot be suspended or demoted.",
        },
      });
      return;
    }

    if (targetId === actor.id && nextSuspended) {
      res.status(400).json({
        error: {
          code: "SELF_SUSPEND_FORBIDDEN",
          message: "You cannot suspend your own active session.",
        },
      });
      return;
    }

    const nextDept =
      req.body?.departmentId !== undefined
        ? req.body.departmentId
          ? String(req.body.departmentId)
          : null
        : row.department_id
        ? String(row.department_id)
        : null;

    db.prepare(
      "UPDATE users SET role = ?, department_id = ?, is_suspended = ? WHERE id = ?"
    ).run(nextRole, nextDept, nextSuspended ? 1 : 0, targetId);

    logAdminAudit({
      actor,
      action: "UPDATE_USER_ACCESS",
      targetType: "user",
      targetId,
      details: `Updated ${String(row.name)}: role=${nextRole}, suspended=${nextSuspended}, dept=${nextDept || "none"}.`,
    });

    res.json({
      user: {
        id: targetId,
        phone: targetPhone,
        name: String(row.name),
        role: nextRole,
        departmentId: nextDept,
        isSuspended: nextSuspended,
      },
    });
  }
);

app.get(
  "/api/admin/departments",
  requireRoles("admin"),
  (_req: Request, res: Response) => {
    const rows = db
      .prepare("SELECT * FROM departments ORDER BY name ASC")
      .all() as Array<Record<string, unknown>>;
    const tickets = db
      .prepare("SELECT department_id, status FROM tickets")
      .all() as Array<{ department_id: string; status: string }>;
    const officers = db
      .prepare(
        "SELECT id, name, department_id FROM users WHERE role IN ('officer','senior_officer','admin')"
      )
      .all() as Array<{ id: string; name: string; department_id: string | null }>;

    res.json({
      departments: rows.map((d) => {
        const dt = tickets.filter((t) => t.department_id === d.id);
        return {
          id: String(d.id),
          name: String(d.name),
          ward: String(d.ward),
          headOfficerId: d.head_officer_id ? String(d.head_officer_id) : null,
          slaTargetHours: Number(d.sla_target_hours),
          totalTickets: dt.length,
          openTickets: dt.filter((t) => t.status !== "citizen_verified").length,
          officersCount: officers.filter((o) => o.department_id === d.id).length,
        };
      }),
    });
  }
);

app.post(
  "/api/admin/departments",
  requireRoles("admin"),
  (req: Request, res: Response) => {
    const actor = (req as Request & { user: AuthUser }).user;
    const name = String(req.body?.name || "").trim().slice(0, 100);
    const ward = String(req.body?.ward || "Ward 7 - Central Delhi").trim().slice(0, 100);
    const slaTargetHours = Math.max(
      1,
      Math.min(168, Math.round(Number(req.body?.slaTargetHours || 12)))
    );
    const headOfficerId = req.body?.headOfficerId
      ? String(req.body.headOfficerId).trim()
      : null;

    if (name.length < 3) {
      res.status(400).json({
        error: { code: "INVALID_NAME", message: "Department name must be at least 3 characters." },
      });
      return;
    }

    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24);
    const id = `dept-${slug || "civic"}-${crypto.randomBytes(2).toString("hex")}`;

    db.prepare(
      "INSERT INTO departments (id, name, ward, head_officer_id, sla_target_hours) VALUES (?, ?, ?, ?, ?)"
    ).run(id, name, ward, headOfficerId, slaTargetHours);

    logAdminAudit({
      actor,
      action: "CREATE_DEPARTMENT",
      targetType: "department",
      targetId: id,
      details: `Created department '${name}' for ${ward} (${slaTargetHours}h SLA).`,
    });

    res.status(201).json({
      department: {
        id,
        name,
        ward,
        headOfficerId,
        slaTargetHours,
        totalTickets: 0,
        openTickets: 0,
        officersCount: 0,
      },
    });
  }
);

// ============================================================================
// Notifications
// ============================================================================

app.get("/api/notifications", (req: Request, res: Response) => {
  const user = getAuthenticatedUser(req);
  const rows = user
    ? (db
        .prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30")
        .all(user.id) as Array<Record<string, unknown>>)
    : (db
        .prepare("SELECT * FROM notifications ORDER BY created_at DESC LIMIT 15")
        .all() as Array<Record<string, unknown>>);

  res.json({
    items: rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      ticketId: r.ticket_id ? String(r.ticket_id) : null,
      channel: String(r.channel),
      title: String(r.title),
      message: String(r.message),
      isRead: Boolean(r.is_read),
      createdAt: String(r.created_at),
    })),
  });
});

app.patch("/api/notifications/:id/read", (req: Request, res: Response) => {
  db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ?").run(
    String(req.params.id)
  );
  res.json({ ok: true });
});

app.post("/api/notifications/read-all", (req: Request, res: Response) => {
  const user = getAuthenticatedUser(req);
  if (user) {
    db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(user.id);
  } else {
    db.prepare("UPDATE notifications SET is_read = 1").run();
  }
  res.json({ ok: true });
});

// ============================================================================
// India Geocoding, Reverse Geocoding & Network Location Fallback
// ============================================================================

function formatIndianAddress(addr: Record<string, string> | undefined, fallback: string): {
  address: string;
  wardLabel: string;
  city: string;
  state: string;
  postcode: string;
  countryCode: string;
} {
  const a = addr || {};
  const locality =
    a.suburb ||
    a.neighbourhood ||
    a.quarter ||
    a.road ||
    a.residential ||
    a.village ||
    a.town ||
    "";
  const city = a.city || a.town || a.state_district || a.county || "New Delhi";
  const state = a.state || "Delhi";
  const postcode = a.postcode || "";
  const countryCode = (a.country_code || "in").toUpperCase();

  const parts = [a.road, locality && locality !== a.road ? locality : "", city, postcode]
    .filter(Boolean);
  const address = parts.length > 0 ? parts.join(", ") : fallback;
  const wardLabel = locality && city && locality !== city
    ? `${locality}, ${city}`
    : `${city}${state ? `, ${state}` : ""}`;

  return { address, wardLabel, city, state, postcode, countryCode };
}

app.get("/api/geo/detect", async (req: Request, res: Response) => {
  const forwarded = String(req.headers["x-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  const rawIp = (forwarded || req.ip || "").replace(/^::ffff:/, "");
  const isPrivate =
    !rawIp ||
    rawIp === "::1" ||
    rawIp.startsWith("127.") ||
    rawIp.startsWith("10.") ||
    rawIp.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(rawIp);
  const ipSeg = isPrivate ? "" : encodeURIComponent(rawIp);

  const tryFetchJson = async (url: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      if (!resp.ok) return null;
      return (await resp.json()) as Record<string, unknown>;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Provider 1: ip-api.com (high accuracy for Indian cities/ISPs)
  const d1 = await tryFetchJson(
    ipSeg ? `http://ip-api.com/json/${ipSeg}` : "http://ip-api.com/json/"
  );
  if (d1 && d1.status === "success" && Number.isFinite(Number(d1.lat)) && Number.isFinite(Number(d1.lon))) {
    res.json({
      lat: Number(Number(d1.lat).toFixed(6)),
      lng: Number(Number(d1.lon).toFixed(6)),
      city: String(d1.city || "New Delhi"),
      region: String(d1.regionName || "Delhi"),
      countryCode: String(d1.countryCode || "IN").toUpperCase(),
      postcode: String(d1.zip || ""),
      source: "network",
    });
    return;
  }

  // Provider 2: geojs.io
  const d2 = await tryFetchJson(
    ipSeg ? `https://get.geojs.io/v1/ip/geo/${ipSeg}.json` : "https://get.geojs.io/v1/ip/geo.json"
  );
  if (d2 && Number.isFinite(Number(d2.latitude)) && Number.isFinite(Number(d2.longitude))) {
    res.json({
      lat: Number(Number(d2.latitude).toFixed(6)),
      lng: Number(Number(d2.longitude).toFixed(6)),
      city: String(d2.city || "New Delhi"),
      region: String(d2.region || "Delhi"),
      countryCode: String(d2.country_code || "IN").toUpperCase(),
      postcode: "",
      source: "network",
    });
    return;
  }

  // Provider 3: ipwho.is
  const d3 = await tryFetchJson(
    ipSeg ? `https://ipwho.is/${ipSeg}` : "https://ipwho.is/"
  );
  if (d3 && d3.success === true && Number.isFinite(Number(d3.latitude)) && Number.isFinite(Number(d3.longitude))) {
    res.json({
      lat: Number(Number(d3.latitude).toFixed(6)),
      lng: Number(Number(d3.longitude).toFixed(6)),
      city: String(d3.city || "New Delhi"),
      region: String(d3.region || "Delhi"),
      countryCode: String(d3.country_code || "IN").toUpperCase(),
      postcode: String(d3.postal || ""),
      source: "network",
    });
    return;
  }

  res.json({
    lat: 28.6315,
    lng: 77.2167,
    city: "New Delhi",
    region: "Delhi",
    countryCode: "IN",
    postcode: "110001",
    source: "fallback",
  });
});

app.get("/api/geo/reverse", async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ error: { code: "INVALID_COORDS", message: "Valid lat and lng are required." } });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1&accept-language=en-IN,en`;
      const resp = await fetch(url, {
        headers: { "User-Agent": "CivicLensAI/1.0 (civic-reporting)" },
        signal: controller.signal,
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          display_name?: string;
          address?: Record<string, string>;
        };
        const formatted = formatIndianAddress(
          data.address,
          data.display_name || `GPS Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`
        );
        res.json(formatted);
        return;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // fallback below
  }

  res.json({
    address: `Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
    wardLabel: "India Civic Network",
    city: "New Delhi",
    state: "Delhi",
    postcode: "",
    countryCode: "IN",
  });
});

app.get("/api/geo/search", async (req: Request, res: Response) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) {
    res.json({ results: [] });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&addressdetails=1&limit=6&accept-language=en-IN,en&q=${encodeURIComponent(q)}`;
      const resp = await fetch(url, {
        headers: { "User-Agent": "CivicLensAI/1.0 (civic-reporting)" },
        signal: controller.signal,
      });
      if (resp.ok) {
        const rows = (await resp.json()) as Array<{
          display_name?: string;
          lat: string;
          lon: string;
          address?: Record<string, string>;
        }>;
        const results = rows.map((row) => {
          const lat = Number(Number(row.lat).toFixed(6));
          const lng = Number(Number(row.lon).toFixed(6));
          const formatted = formatIndianAddress(row.address, row.display_name || q);
          return {
            label: row.display_name || formatted.address,
            shortLabel: formatted.address,
            wardLabel: formatted.wardLabel,
            lat,
            lng,
            city: formatted.city,
            state: formatted.state,
            postcode: formatted.postcode,
          };
        });
        res.json({ results });
        return;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // ignore upstream error
  }

  res.json({ results: [] });
});

// ============================================================================
// WhatsApp Business API Webhook (Photo + Shared Location -> Ticket ID Reply)
// ============================================================================

app.get("/api/webhook/whatsapp", (req: Request, res: Response) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === CONFIG.whatsappVerifyToken) {
    res.status(200).send(String(challenge || ""));
    return;
  }
  res.status(403).json({ error: { code: "WEBHOOK_FORBIDDEN", message: "Invalid verify token." } });
});

app.post("/api/webhook/whatsapp", async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const phone = String(body.from || "+919811099999").replace(/[^\d+]/g, "");
    const lat = Number(body.location?.latitude ?? 28.6318);
    const lng = Number(body.location?.longitude ?? 77.2170);
    const address = String(body.location?.address || "Ward 7 - Central Delhi Pin");
    const caption = String(body.caption || "Reported via WhatsApp Civic Intake");

    let user = db
      .prepare("SELECT id, phone, name, role, department_id FROM users WHERE phone = ?")
      .get(phone) as
      | { id: string; phone: string; name: string; role: UserRole; department_id: string | null }
      | undefined;
    if (!user) {
      const uid = `usr-wa-${Date.now()}`;
      db.prepare(
        "INSERT INTO users (id, phone, name, role, department_id, created_at) VALUES (?, ?, ?, 'citizen', NULL, ?)"
      ).run(uid, phone, `WhatsApp Citizen (${phone.slice(-4)})`, new Date().toISOString());
      user = { id: uid, phone, name: `WhatsApp Citizen (${phone.slice(-4)})`, role: "citizen", department_id: null };
    }

    const resolved = resolveBase64FromInput({
      imageBase64: body.imageBase64,
      mimeType: body.mimeType,
      samplePath: body.sampleImagePath || "/src/assets/images/pothole_ar_scan_1796059174388.jpg",
    });

    const analysis = resolved
      ? await analyzeCivicPhoto({
          base64Data: resolved.base64,
          mimeType: resolved.mimeType,
          address,
          notes: caption,
        })
      : {
          issueType: "other" as IssueType,
          title: "WhatsApp Civic Report",
          severity: 3,
          confidence: 70,
          shortDescription: caption,
          reason: "WhatsApp intake.",
          complaintDraft: caption,
          sensitiveSiteVisible: false,
          retakeRequired: false,
          degraded: true,
        };

    const photoUrl = body.imageBase64
      ? (
          await storageProvider.savePhoto({
            base64Data: String(body.imageBase64),
            mimeType: String(body.mimeType || "image/jpeg"),
            prefix: "wa",
          })
        ).url
      : "/src/assets/images/pothole_ar_scan_1796059174388.jpg";

    const result = await createOrMergeTicketCore({
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        departmentId: user.department_id,
      },
      issueType: analysis.issueType,
      title: analysis.title,
      shortDescription: analysis.shortDescription,
      complaintDraft: analysis.complaintDraft,
      aiReason: analysis.reason,
      severity: analysis.severity,
      confidence: analysis.confidence,
      sensitiveSiteVisible: analysis.sensitiveSiteVisible,
      lat,
      lng,
      address,
      photoUrl,
    });

    const replyText = result.merged
      ? `Civic Lens AI: Merged into existing ticket ${result.ticket.code} (${result.distanceMeters}m away). Priority score is now ${result.ticket.priorityScore}.`
      : `Civic Lens AI: Ticket ${result.ticket.code} created & routed to ${result.ticket.departmentName}. Track live updates in Ward 7.`;

    dispatchNotification({
      userId: user.id,
      ticketId: result.ticket.id,
      channel: "whatsapp",
      title: `WhatsApp Reply (${result.ticket.code})`,
      message: replyText,
    });

    res.json({
      ticketId: result.ticket.id,
      ticketCode: result.ticket.code,
      merged: result.merged,
      replyText,
    });
  } catch (err) {
    res.status(400).json({
      error: {
        code: "WHATSAPP_WEBHOOK_FAILED",
        message: err instanceof Error ? err.message : "Failed to process WhatsApp report.",
      },
    });
  }
});

// Global API error handler
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled server error on", req.method, req.originalUrl, err);
  if (res.headersSent) return;
  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: err instanceof Error ? err.message : "Unexpected server error.",
    },
  });
});

// ============================================================================
// Vite Dev Middleware / Static Production Mounting
// ============================================================================

async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  httpServer.listen(CONFIG.port, "0.0.0.0", () => {
    console.log(`Civic Lens AI running on http://0.0.0.0:${CONFIG.port}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}

export { app };
export default app;
