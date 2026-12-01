import crypto from "crypto";
import fs from "fs";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";
import { CONFIG, IssueType } from "./config.ts";
import { db } from "./db.ts";

// ============================================================================
// 1. Storage Provider (LocalDisk with EXIF stripping + S3 Pilot Interface)
// ============================================================================

export interface StorageProvider {
  savePhoto(params: {
    base64Data: string;
    mimeType: string;
    prefix: string;
  }): Promise<{ url: string; mimeType: string; bytes: number }>;
}

const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Strips EXIF / APP1..APP15 metadata segments from JPEG buffers and ancillary
 * metadata chunks from PNG buffers so uploaded photos never leak device GPS/EXIF.
 */
export function stripImageExifAndValidate(
  buffer: Buffer,
  declaredMime: string
): { cleanBuffer: Buffer; detectedMime: string; ext: string } {
  if (buffer.length < 12) {
    throw new Error("Uploaded file is too small to be a valid image.");
  }
  if (buffer.length > MAX_PHOTO_BYTES) {
    throw new Error("Uploaded image exceeds the 8 MB maximum file size.");
  }

  // Detect JPEG (FF D8 FF)
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
    let offset = 2;
    while (offset + 3 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      if (marker === 0xda) {
        // Start of Scan: copy remainder of image entropy stream
        out.push(buffer.subarray(offset));
        break;
      }
      if (marker === 0xd9) {
        out.push(Buffer.from([0xff, 0xd9]));
        break;
      }
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        out.push(buffer.subarray(offset, offset + 2));
        offset += 2;
        continue;
      }
      const segLen = buffer.readUInt16BE(offset + 2);
      if (segLen < 2 || offset + 2 + segLen > buffer.length) break;
      // Strip APP1..APP15 (0xE1..0xEF) and COM (0xFE) to remove EXIF/XMP/IPTC
      const isMetadataMarker =
        (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
      if (!isMetadataMarker) {
        out.push(buffer.subarray(offset, offset + 2 + segLen));
      }
      offset += 2 + segLen;
    }
    return {
      cleanBuffer: Buffer.concat(out),
      detectedMime: "image/jpeg",
      ext: "jpg",
    };
  }

  // Detect PNG (89 50 4E 47 0D 0A 1A 0A)
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    const out: Buffer[] = [buffer.subarray(0, 8)];
    let offset = 8;
    const criticalAndDisplayChunks = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS"]);
    while (offset + 12 <= buffer.length) {
      const len = buffer.readUInt32BE(offset);
      const chunkType = buffer.subarray(offset + 4, offset + 8).toString("ascii");
      const totalChunk = 12 + len;
      if (offset + totalChunk > buffer.length) break;
      // Strip eXIf, tEXt, zTXt, iTXt, pHYs metadata chunks
      if (criticalAndDisplayChunks.has(chunkType)) {
        out.push(buffer.subarray(offset, offset + totalChunk));
      }
      offset += totalChunk;
      if (chunkType === "IEND") break;
    }
    return {
      cleanBuffer: Buffer.concat(out),
      detectedMime: "image/png",
      ext: "png",
    };
  }

  // Detect WebP (RIFF....WEBP)
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { cleanBuffer: buffer, detectedMime: "image/webp", ext: "webp" };
  }

  if (!ALLOWED_MIME_TYPES.has(declaredMime)) {
    throw new Error("Unsupported image format. Please upload JPEG, PNG, or WebP.");
  }
  throw new Error("Invalid image signature; file contents do not match JPEG/PNG/WebP.");
}

export class LocalDiskStorageProvider implements StorageProvider {
  private uploadDir: string;

  constructor(uploadDir: string) {
    this.uploadDir = path.resolve(process.cwd(), uploadDir);
    fs.mkdirSync(this.uploadDir, { recursive: true });
  }

  async savePhoto(params: {
    base64Data: string;
    mimeType: string;
    prefix: string;
  }): Promise<{ url: string; mimeType: string; bytes: number }> {
    const raw = params.base64Data.replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(raw, "base64");
    const { cleanBuffer, detectedMime, ext } = stripImageExifAndValidate(
      buffer,
      params.mimeType
    );

    const safePrefix = params.prefix.replace(/[^a-zA-Z0-9_-]/g, "");
    const filename = `${safePrefix}-${Date.now()}-${crypto
      .randomBytes(4)
      .toString("hex")}.${ext}`;
    const fullPath = path.resolve(this.uploadDir, filename);
    if (!fullPath.startsWith(this.uploadDir + path.sep)) {
      throw new Error("Invalid storage target path.");
    }
    fs.writeFileSync(fullPath, cleanBuffer);
    return {
      url: `/uploads/${filename}`,
      mimeType: detectedMime,
      bytes: cleanBuffer.length,
    };
  }
}

export class S3StorageProviderStub implements StorageProvider {
  private fallback = new LocalDiskStorageProvider(CONFIG.uploadDir);

  async savePhoto(params: {
    base64Data: string;
    mimeType: string;
    prefix: string;
  }): Promise<{ url: string; mimeType: string; bytes: number }> {
    console.log(
      `[Storage:S3-Pilot] Bucket=${process.env.S3_BUCKET || "unset"} — falling back to LocalDisk in prototype runtime.`
    );
    return this.fallback.savePhoto(params);
  }
}

export const storageProvider: StorageProvider =
  CONFIG.storageProvider === "s3"
    ? new S3StorageProviderStub()
    : new LocalDiskStorageProvider(CONFIG.uploadDir);

// ============================================================================
// 2. OTP Provider (Real SMS Only: MSG91 / 2Factor.in / Twilio)
// ============================================================================

export class OtpDeliveryError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, code = "SMS_DELIVERY_FAILED", statusCode = 502) {
    super(message);
    this.name = "OtpDeliveryError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface OtpProvider {
  readonly name: string;
  sendOtp(
    phone: string,
    code: string
  ): Promise<{ delivered: boolean; provider: string }>;
}

class UnconfiguredOtpProvider implements OtpProvider {
  public readonly name = "unconfigured";

  async sendOtp(_phone: string, _code: string): Promise<{ delivered: boolean; provider: string }> {
    throw new OtpDeliveryError(
      "SMS OTP gateway is not configured on the server yet. Set OTP_PROVIDER (msg91, 2factor, or twilio) and your SMS provider credentials in environment variables to deliver real OTPs to mobile phones.",
      "SMS_PROVIDER_NOT_CONFIGURED",
      503
    );
  }
}

class Msg91OtpProvider implements OtpProvider {
  public readonly name = "msg91";

  async sendOtp(phone: string, code: string) {
    const authKey = CONFIG.msg91AuthKey.trim();
    const templateId = CONFIG.msg91TemplateId.trim();
    if (!authKey || !templateId) {
      throw new OtpDeliveryError(
        "MSG91 SMS provider is selected, but MSG91_AUTH_KEY or MSG91_TEMPLATE_ID is missing.",
        "SMS_PROVIDER_NOT_CONFIGURED",
        503
      );
    }

    // MSG91 expects Indian numbers in 91XXXXXXXXXX format (no leading +)
    const mobile = phone.replace(/^\+/, "");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);

    try {
      const resp = await fetch("https://control.msg91.com/api/v5/otp", {
        method: "POST",
        headers: {
          authkey: authKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          template_id: templateId,
          mobile,
          otp: code,
          otp_expiry: Math.ceil(CONFIG.otpExpirySeconds / 60),
          ...(CONFIG.msg91SenderId ? { sender: CONFIG.msg91SenderId } : {}),
        }),
        signal: controller.signal,
      });

      const bodyText = await resp.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(bodyText) as Record<string, unknown>;
      } catch {
        // non-JSON upstream response
      }

      if (!resp.ok || parsed.type === "error") {
        const msg =
          typeof parsed.message === "string" && parsed.message
            ? parsed.message
            : `SMS gateway error (HTTP ${resp.status})`;
        throw new OtpDeliveryError(
          `Failed to dispatch SMS OTP via MSG91: ${msg}`,
          "SMS_DELIVERY_FAILED",
          502
        );
      }

      return { delivered: true, provider: "msg91" };
    } catch (err) {
      if (err instanceof OtpDeliveryError) throw err;
      throw new OtpDeliveryError(
        err instanceof Error && err.name === "AbortError"
          ? "SMS gateway request timed out. Please try again."
          : "Unable to reach SMS gateway. Please try again shortly.",
        "SMS_DELIVERY_FAILED",
        502
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

class TwoFactorOtpProvider implements OtpProvider {
  public readonly name = "2factor";

  async sendOtp(phone: string, code: string) {
    const apiKey = CONFIG.twoFactorApiKey.trim();
    if (!apiKey) {
      throw new OtpDeliveryError(
        "2Factor SMS provider is selected, but TWOFACTOR_API_KEY is missing.",
        "SMS_PROVIDER_NOT_CONFIGURED",
        503
      );
    }

    const templateSeg = CONFIG.twoFactorTemplateName.trim()
      ? `/${encodeURIComponent(CONFIG.twoFactorTemplateName.trim())}`
      : "";
    // phone is pre-validated to ^\+91[6-9]\d{9}$ so passing it cleanly avoids %2B proxy issues
    const url = `https://2factor.in/API/V1/${encodeURIComponent(
      apiKey
    )}/SMS/${phone}/${encodeURIComponent(code)}${templateSeg}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch(url, { method: "GET", signal: controller.signal });
      const bodyText = await resp.text();
      let data: { Status?: string; Details?: string } = {};
      try {
        data = JSON.parse(bodyText) as { Status?: string; Details?: string };
      } catch {
        // non-JSON upstream response
      }
      if (!resp.ok || data.Status !== "Success") {
        throw new OtpDeliveryError(
          `Failed to dispatch SMS OTP via 2Factor: ${data.Details || `HTTP ${resp.status}`}`,
          "SMS_DELIVERY_FAILED",
          502
        );
      }
      return { delivered: true, provider: "2factor" };
    } catch (err) {
      if (err instanceof OtpDeliveryError) throw err;
      throw new OtpDeliveryError(
        err instanceof Error && err.name === "AbortError"
          ? "2Factor SMS gateway request timed out. Please try again."
          : "Unable to reach 2Factor SMS gateway. Please try again shortly.",
        "SMS_DELIVERY_FAILED",
        502
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

class TwilioOtpProvider implements OtpProvider {
  public readonly name = "twilio";

  async sendOtp(phone: string, code: string) {
    const sid = CONFIG.twilioAccountSid.trim();
    const token = CONFIG.twilioAuthToken.trim();
    const from = CONFIG.twilioFromNumber.trim();
    if (!sid || !token || !from) {
      throw new OtpDeliveryError(
        "Twilio SMS provider is selected, but TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, or TWILIO_FROM_NUMBER is missing.",
        "SMS_PROVIDER_NOT_CONFIGURED",
        503
      );
    }

    const auth = Buffer.from(`${sid}:${token}`).toString("base64");
    const form = new URLSearchParams({
      To: phone,
      From: from,
      Body: `Your Civic Lens AI verification code is ${code}. Valid for 5 minutes. Do not share this OTP.`,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          signal: controller.signal,
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!resp.ok) {
        throw new OtpDeliveryError(
          `Failed to dispatch SMS OTP via Twilio: ${data.message || `HTTP ${resp.status}`}`,
          "SMS_DELIVERY_FAILED",
          502
        );
      }
      return { delivered: true, provider: "twilio" };
    } catch (err) {
      if (err instanceof OtpDeliveryError) throw err;
      throw new OtpDeliveryError(
        "Unable to reach Twilio SMS gateway. Please try again shortly.",
        "SMS_DELIVERY_FAILED",
        502
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

function createOtpProvider(): OtpProvider {
  switch (CONFIG.otpProvider) {
    case "msg91":
      return new Msg91OtpProvider();
    case "2factor":
      return new TwoFactorOtpProvider();
    case "twilio":
      return new TwilioOtpProvider();
    default:
      return new UnconfiguredOtpProvider();
  }
}

export const otpProvider: OtpProvider = createOtpProvider();

// ============================================================================
// 3. Notify Provider (Console / SMS / WhatsApp + DB Persistence)
// ============================================================================

export function dispatchNotification(params: {
  userId: string;
  ticketId: string | null;
  title: string;
  message: string;
  channel?: "console" | "sms" | "whatsapp";
}): void {
  const ch = params.channel || (CONFIG.notifyProvider as "console" | "sms" | "whatsapp") || "console";
  const id = `notif-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  db.prepare(
    `INSERT INTO notifications (id, user_id, ticket_id, channel, title, message, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    params.userId,
    params.ticketId,
    ch,
    params.title,
    params.message,
    new Date().toISOString()
  );
  console.log(`[Notify:${ch.toUpperCase()}] -> ${params.userId}: ${params.title} | ${params.message}`);
}

// ============================================================================
// 4. AI Vision Provider (Claude API primary + Gemini optional + graceful fallback)
// ============================================================================

export interface VisionAnalysisOutput {
  issueType: IssueType;
  title: string;
  severity: number;
  confidence: number;
  shortDescription: string;
  reason: string;
  complaintDraft: string;
  sensitiveSiteVisible: boolean;
  retakeRequired: boolean;
  degraded: boolean;
}

export interface VisionVerifyOutput {
  samePlace: boolean;
  isRepaired: boolean;
  confidence: number;
  reason: string;
  degraded: boolean;
}

function normalizeIssueType(raw: string): IssueType {
  const v = String(raw || "").toLowerCase().trim();
  if (v === "pothole" || v.includes("road") || v.includes("asphalt")) return "pothole";
  if (v === "garbage" || v.includes("trash") || v.includes("dump")) return "garbage";
  if (v === "streetlight" || v.includes("light") || v.includes("lamp") || v.includes("electric"))
    return "streetlight";
  if (v === "water_leak" || v.includes("water") || v.includes("pipe")) return "water_leak";
  if (v === "drain" || v.includes("sewer") || v.includes("flood")) return "drain";
  return "other";
}

function extractJsonObject(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("Response did not contain JSON object.");
    return JSON.parse(match[0]) as Record<string, unknown>;
  }
}

async function callClaudeVision(
  prompt: string,
  images: Array<{ base64: string; mimeType: string }>
): Promise<Record<string, unknown>> {
  const content: Array<Record<string, unknown>> = images.map((img) => ({
    type: "image",
    source: {
      type: "base64",
      media_type: img.mimeType,
      data: img.base64,
    },
  }));
  content.push({ type: "text", text: prompt });

  let lastErr: Error | null = null;
  // Retry once on bad JSON as required
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": CONFIG.anthropicApiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: CONFIG.model,
        max_tokens: 900,
        messages: [{ role: "user", content }],
      }),
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Vision upstream returned ${res.status}: ${errBody.slice(0, 160)}`);
    }
    const json = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
    };
    const rawText =
      json.content?.find((c) => c.type === "text")?.text || "";
    try {
      return extractJsonObject(rawText);
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error("Invalid JSON from vision model");
    }
  }
  throw lastErr || new Error("Failed to parse structured JSON after retry.");
}

async function callGeminiVision(
  prompt: string,
  images: Array<{ base64: string; mimeType: string }>,
  schema: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const ai = new GoogleGenAI({
    apiKey: CONFIG.geminiApiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
  const parts = [
    ...images.map((img) => ({
      inlineData: { mimeType: img.mimeType, data: img.base64 },
    })),
    { text: prompt },
  ];

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: { parts },
      config: {
        responseMimeType: "application/json",
        responseSchema: schema as never,
      },
    });
    try {
      return extractJsonObject(response.text || "{}");
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error("Invalid JSON from vision model");
    }
  }
  throw lastErr || new Error("Failed to parse structured JSON after retry.");
}

export async function analyzeCivicPhoto(params: {
  base64Data: string;
  mimeType: string;
  address: string;
  notes?: string;
}): Promise<VisionAnalysisOutput> {
  const cleanB64 = params.base64Data.replace(/^data:[^;]+;base64,/, "");
  const hasClaude =
    Boolean(CONFIG.anthropicApiKey) &&
    CONFIG.anthropicApiKey !== "MY_ANTHROPIC_API_KEY";
  const hasGemini =
    Boolean(CONFIG.geminiApiKey) &&
    CONFIG.geminiApiKey !== "MY_GEMINI_API_KEY";

  const prompt = `Analyze this civic infrastructure photo at "${params.address}".
Citizen notes: "${params.notes || "None"}".
Return ONLY strict JSON with these exact keys:
- issue_type: one of "pothole", "garbage", "streetlight", "water_leak", "drain", "other"
- title: concise 3-5 word title
- severity: integer 1 to 5
- confidence: integer 0 to 100
- short_description: 1-2 sentence description of the civic defect
- reason: concise one-line rationale for the classification and severity
- complaint_draft: a formal 4-line municipal complaint draft separated by newlines
- sensitive_site_visible: boolean (true only if a school, hospital, clinic, or emergency entrance is visible)`;

  if (!hasClaude && !hasGemini) {
    return {
      issueType: "other",
      title: "Manual Inspection Report",
      severity: 3,
      confidence: 0,
      shortDescription:
        "Automated vision key is not configured in this environment. Select the issue type below to continue.",
      reason: "Manual classification fallback active.",
      complaintDraft: `To: Municipal Operations — Ward 7\nSubject: Citizen Hazard Report at ${params.address}\nDetails: ${params.notes || "Civic maintenance issue observed at street level."}\nAction Requested: Inspect and schedule repair within standard SLA.`,
      sensitiveSiteVisible: false,
      retakeRequired: false,
      degraded: true,
    };
  }

  try {
    let raw: Record<string, unknown>;
    if (hasClaude) {
      raw = await callClaudeVision(prompt, [
        { base64: cleanB64, mimeType: params.mimeType },
      ]);
    } else {
      raw = await callGeminiVision(
        prompt,
        [{ base64: cleanB64, mimeType: params.mimeType }],
        {
          type: Type.OBJECT,
          properties: {
            issue_type: { type: Type.STRING },
            title: { type: Type.STRING },
            severity: { type: Type.INTEGER },
            confidence: { type: Type.INTEGER },
            short_description: { type: Type.STRING },
            reason: { type: Type.STRING },
            complaint_draft: { type: Type.STRING },
            sensitive_site_visible: { type: Type.BOOLEAN },
          },
        }
      );
    }

    const confidence = Math.max(0, Math.min(100, Math.round(Number(raw.confidence ?? 85))));
    const severity = Math.max(1, Math.min(5, Math.round(Number(raw.severity ?? 3))));
    const issueType = normalizeIssueType(String(raw.issue_type || "other"));
    return {
      issueType,
      title: String(raw.title || "Civic Infrastructure Issue"),
      severity,
      confidence,
      shortDescription: String(
        raw.short_description || "Detected street-level infrastructure issue."
      ),
      reason: String(raw.reason || "Visual inspection completed."),
      complaintDraft: String(
        raw.complaint_draft ||
          `To: Municipal Operations\nSubject: Repair Request at ${params.address}\nDescription: Civic hazard detected.\nAction: Dispatch field crew.`
      ),
      sensitiveSiteVisible: Boolean(raw.sensitive_site_visible),
      retakeRequired: confidence < 50,
      degraded: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Vision analysis unavailable";
    return {
      issueType: "other",
      title: "Manual Inspection Report",
      severity: 3,
      confidence: 0,
      shortDescription: `Automated analysis degraded (${msg}). Please select the issue type manually below.`,
      reason: "Degraded gracefully to manual triage.",
      complaintDraft: `To: Municipal Operations — Ward 7\nSubject: Citizen Hazard Report at ${params.address}\nDetails: ${params.notes || "Civic maintenance issue observed at street level."}\nAction Requested: Inspect and schedule repair within standard SLA.`,
      sensitiveSiteVisible: false,
      retakeRequired: false,
      degraded: true,
    };
  }
}

export async function compareBeforeAfterPhotos(params: {
  beforeBase64: string;
  beforeMime: string;
  afterBase64: string;
  afterMime: string;
  ticketTitle: string;
  address: string;
}): Promise<VisionVerifyOutput> {
  const hasClaude =
    Boolean(CONFIG.anthropicApiKey) &&
    CONFIG.anthropicApiKey !== "MY_ANTHROPIC_API_KEY";
  const hasGemini =
    Boolean(CONFIG.geminiApiKey) &&
    CONFIG.geminiApiKey !== "MY_GEMINI_API_KEY";

  if (!hasClaude && !hasGemini) {
    return {
      samePlace: true,
      isRepaired: true,
      confidence: 0,
      reason:
        "Automated visual comparison unavailable without API key; officer uploaded photo recorded for citizen confirmation.",
      degraded: true,
    };
  }

  const prompt = `Compare the BEFORE (image 1) and AFTER (image 2) photos for "${params.ticketTitle}" at "${params.address}".
Return ONLY strict JSON:
- same_place: boolean (are these photos of the same street/location?)
- is_repaired: boolean (is the defect resolved cleanly?)
- confidence: integer 0 to 100
- reason: one concise sentence explaining your verdict.`;

  try {
    let raw: Record<string, unknown>;
    const imgs = [
      {
        base64: params.beforeBase64.replace(/^data:[^;]+;base64,/, ""),
        mimeType: params.beforeMime,
      },
      {
        base64: params.afterBase64.replace(/^data:[^;]+;base64,/, ""),
        mimeType: params.afterMime,
      },
    ];
    if (hasClaude) {
      raw = await callClaudeVision(prompt, imgs);
    } else {
      raw = await callGeminiVision(prompt, imgs, {
        type: Type.OBJECT,
        properties: {
          same_place: { type: Type.BOOLEAN },
          is_repaired: { type: Type.BOOLEAN },
          confidence: { type: Type.INTEGER },
          reason: { type: Type.STRING },
        },
      });
    }

    return {
      samePlace: Boolean(raw.same_place ?? true),
      isRepaired: Boolean(raw.is_repaired ?? true),
      confidence: Math.max(0, Math.min(100, Math.round(Number(raw.confidence ?? 90)))),
      reason: String(raw.reason || "Before and after visual comparison completed."),
      degraded: false,
    };
  } catch (err) {
    return {
      samePlace: true,
      isRepaired: true,
      confidence: 0,
      reason:
        err instanceof Error
          ? `Automated check degraded (${err.message}); awaiting citizen confirmation.`
          : "Automated check degraded; awaiting citizen confirmation.",
      degraded: true,
    };
  }
}
