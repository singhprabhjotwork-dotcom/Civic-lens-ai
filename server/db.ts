import { DatabaseSync } from "node:sqlite";
import path from "path";
import crypto from "crypto";
import {
  computePriorityScore,
  CONFIG,
  IssueType,
  SLA_ROUTING_TABLE,
  TicketLifecycleStatus,
} from "./config.ts";

const dbPath = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : process.env.VERCEL
  ? path.join("/tmp", "civic_lens.db")
  : path.resolve(process.cwd(), "civic_lens.db");
export const db = new DatabaseSync(dbPath);

export function initDatabase(): void {
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("PRAGMA journal_mode = WAL;");
  } catch {
    // Fallback cleanly if filesystem limits WAL mode
  }
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('citizen','officer','senior_officer','admin')),
      department_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ward TEXT NOT NULL,
      head_officer_id TEXT,
      sla_target_hours INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      ward TEXT NOT NULL,
      issue_type TEXT NOT NULL,
      title TEXT NOT NULL,
      short_description TEXT NOT NULL,
      complaint_draft TEXT NOT NULL,
      ai_reason TEXT NOT NULL,
      severity INTEGER NOT NULL CHECK(severity BETWEEN 1 AND 5),
      confidence INTEGER NOT NULL CHECK(confidence BETWEEN 0 AND 100),
      sensitive_site_visible INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      department_id TEXT NOT NULL,
      assigned_officer_id TEXT,
      reporter_id TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      address TEXT NOT NULL,
      reports_count INTEGER NOT NULL DEFAULT 1,
      priority_score INTEGER NOT NULL,
      escalation_level INTEGER NOT NULL DEFAULT 0,
      reopen_count INTEGER NOT NULL DEFAULT 0,
      before_photo_url TEXT NOT NULL,
      after_photo_url TEXT,
      ai_verify_same_place INTEGER,
      ai_verify_repaired INTEGER,
      ai_verify_confidence INTEGER,
      ai_verify_reason TEXT,
      deadline_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      verified_at TEXT
    );

    CREATE TABLE IF NOT EXISTS ticket_reports (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      reporter_phone TEXT NOT NULL,
      note TEXT NOT NULL,
      photo_url TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('before','after','merge')),
      url TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS status_events (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_label TEXT NOT NULL,
      note TEXT NOT NULL,
      audit_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      ticket_id TEXT,
      channel TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      consumed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      actor_phone TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Non-destructive additive migrations for existing databases
  const safeMigrations = [
    "ALTER TABLE users ADD COLUMN is_suspended INTEGER NOT NULL DEFAULT 0;",
    "ALTER TABLE users ADD COLUMN city TEXT NOT NULL DEFAULT 'New Delhi';",
    "ALTER TABLE tickets ADD COLUMN city TEXT NOT NULL DEFAULT 'New Delhi';",
    "ALTER TABLE tickets ADD COLUMN remarks TEXT NOT NULL DEFAULT '';",
  ];
  for (const sql of safeMigrations) {
    try {
      db.exec(sql);
    } catch {
      // Column already exists
    }
  }

  const countRow = db
    .prepare("SELECT COUNT(*) as cnt FROM tickets")
    .get() as { cnt: number };
  if (countRow.cnt === 0) {
    seedInitialData();
  }

  // Remove legacy #402 / #814 suffix on seeded sample citizen names if present
  db.prepare(
    "UPDATE users SET name = 'Aarav Sharma' WHERE id = 'usr-cit-1' AND name LIKE '%#402%'"
  ).run();
  db.prepare(
    "UPDATE users SET name = 'Ananya Verma' WHERE id = 'usr-cit-2' AND name LIKE '%#814%'"
  ).run();

  // Remove legacy dummy admin row if present so only registered ADMIN_PHONE holds Super Admin
  db.prepare(
    "DELETE FROM users WHERE id = 'usr-adm-1' AND phone = '+919811090001'"
  ).run();

  // Bootstrap or enforce initial Super Admin from ADMIN_PHONE (+919473342939 default)
  const adminPhone = CONFIG.adminPhone;
  const existingAdmin = db
    .prepare("SELECT id, role FROM users WHERE phone = ?")
    .get(adminPhone) as { id: string; role: string } | undefined;

  if (!existingAdmin) {
    db.prepare(
      `INSERT INTO users (id, phone, name, role, department_id, is_suspended, city, created_at)
       VALUES (?, ?, 'Super Administrator', 'admin', NULL, 0, 'New Delhi', ?)`
    ).run(`usr-superadmin`, adminPhone, new Date().toISOString());
  } else if (existingAdmin.role !== "admin") {
    db.prepare(
      "UPDATE users SET role = 'admin', is_suspended = 0 WHERE id = ?"
    ).run(existingAdmin.id);
  }
}

function makeHash(seed: string): string {
  return "0x" + crypto.createHash("sha256").update(seed).digest("hex").slice(0, 12);
}

export function seedInitialData(): void {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
  const hoursFromNow = (h: number) => new Date(now + h * 3600_000).toISOString();

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (id, phone, name, role, department_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const users = [
    ["usr-cit-1", "+919811010402", "Aarav Sharma", "citizen", null],
    ["usr-cit-2", "+919811010814", "Ananya Verma", "citizen", null],
    ["usr-off-1", "+919811020001", "Officer Rajesh Kumar", "officer", "dept-roads"],
    ["usr-off-2", "+919811020002", "Officer Vikram Patel", "officer", "dept-electrical"],
    ["usr-off-3", "+919811020003", "Officer Priya Nair", "officer", "dept-water"],
    ["usr-sen-1", "+919811030001", "Senior Officer Meera Deshmukh", "senior_officer", "dept-roads"],
  ] as const;

  for (const [id, phone, name, role, deptId] of users) {
    insertUser.run(id, phone, name, role, deptId, hoursAgo(120));
  }

  const insertDept = db.prepare(`
    INSERT OR IGNORE INTO departments (id, name, ward, head_officer_id, sla_target_hours)
    VALUES (?, ?, ?, ?, ?)
  `);

  const departments = [
    ["dept-roads", "Public Works & Roads", "Ward 7 - Central Delhi", "usr-off-1", 12],
    ["dept-electrical", "Street Lighting & Electrical", "Ward 7 - Central Delhi", "usr-off-2", 6],
    ["dept-water", "Water & Drainage Authority", "Ward 7 - Central Delhi", "usr-off-3", 4],
    ["dept-sanitation", "Sanitation & Solid Waste", "Ward 7 - Central Delhi", "usr-sen-1", 8],
  ] as const;

  for (const [id, name, ward, head, sla] of departments) {
    insertDept.run(id, name, ward, head, sla);
  }

  const sampleBeforePothole = "/src/assets/images/pothole_ar_scan_1796059174388.jpg";
  const sampleAfterRoad = "/src/assets/images/road_repair_after_1796059175063.jpg";
  const sampleDrain = "/src/assets/images/storm_drain_issue_1796059175895.jpg";
  const sampleTransformer = "/src/assets/images/transformer_spark_issue_1796059175904.jpg";

  interface SeedSpec {
    code: string;
    type: IssueType;
    title: string;
    desc: string;
    severity: number;
    confidence: number;
    sensitive: boolean;
    status: TicketLifecycleStatus;
    lat: number;
    lng: number;
    address: string;
    reports: number;
    ageHours: number;
    deadlineOffsetHours: number;
    escalation: number;
    reopenCount: number;
    reporterId: string;
    officerId: string | null;
    beforePhoto: string;
    afterPhoto: string | null;
    verifiedHoursAfterCreate?: number;
  }

  const specs: SeedSpec[] = [
    {
      code: "CL-9481",
      type: "pothole",
      title: "Pothole & Base Fracture",
      desc: "Deep sub-base asphalt collapse near school crossing at Janpath Marg.",
      severity: 5,
      confidence: 99,
      sensitive: true,
      status: "fixed",
      lat: 28.6315,
      lng: 77.2167,
      address: "Janpath Marg & Outer Circle",
      reports: 5,
      ageHours: 5,
      deadlineOffsetHours: 7,
      escalation: 0,
      reopenCount: 0,
      reporterId: "usr-cit-1",
      officerId: "usr-off-1",
      beforePhoto: sampleBeforePothole,
      afterPhoto: sampleAfterRoad,
    },
    {
      code: "TK-8021",
      type: "drain",
      title: "Storm Drain Backflow",
      desc: "Clogged catch-basin causing standing rainwater near metro pedestrian exit.",
      severity: 4,
      confidence: 96,
      sensitive: true,
      status: "in_progress",
      lat: 28.6304,
      lng: 77.2241,
      address: "Barakhamba Road & Metro Gate 2",
      reports: 3,
      ageHours: 2,
      deadlineOffsetHours: 4,
      escalation: 0,
      reopenCount: 0,
      reporterId: "usr-cit-1",
      officerId: "usr-off-3",
      beforePhoto: sampleDrain,
      afterPhoto: null,
    },
    {
      code: "TK-7980",
      type: "streetlight",
      title: "Live Transformer & Lamp Arc",
      desc: "Utility pole transformer housing scorching with flickering streetlamp.",
      severity: 5,
      confidence: 98,
      sensitive: true,
      status: "assigned",
      lat: 28.6295,
      lng: 77.2122,
      address: "Baba Kharak Singh Marg Sub-Station",
      reports: 4,
      ageHours: 14,
      deadlineOffsetHours: -8,
      escalation: 2,
      reopenCount: 0,
      reporterId: "usr-cit-2",
      officerId: "usr-off-2",
      beforePhoto: sampleTransformer,
      afterPhoto: null,
    },
    {
      code: "TK-7994",
      type: "garbage",
      title: "Illegal Commercial Dumping",
      desc: "Construction debris obstructing service lane beside Minto Road.",
      severity: 4,
      confidence: 95,
      sensitive: false,
      status: "in_progress",
      lat: 28.6348,
      lng: 77.2238,
      address: "Minto Road Service Lane",
      reports: 3,
      ageHours: 9,
      deadlineOffsetHours: -1,
      escalation: 1,
      reopenCount: 0,
      reporterId: "usr-cit-2",
      officerId: "usr-off-1",
      beforePhoto: sampleBeforePothole,
      afterPhoto: null,
    },
    {
      code: "TK-7965",
      type: "water_leak",
      title: "Curb Valve Main Seepage",
      desc: "Pressurized clear water leaking from municipal valve pit.",
      severity: 4,
      confidence: 93,
      sensitive: false,
      status: "submitted",
      lat: 28.6238,
      lng: 77.2139,
      address: "Sansad Marg & Patel Chowk",
      reports: 2,
      ageHours: 6,
      deadlineOffsetHours: -2,
      escalation: 1,
      reopenCount: 0,
      reporterId: "usr-cit-1",
      officerId: null,
      beforePhoto: sampleDrain,
      afterPhoto: null,
    },
    {
      code: "TK-7950",
      type: "pothole",
      title: "Hospital Ambulance Apron Sinkhole",
      desc: "30cm depression directly outside RML Hospital Emergency gate.",
      severity: 5,
      confidence: 97,
      sensitive: true,
      status: "in_progress",
      lat: 28.6261,
      lng: 77.2025,
      address: "RML Hospital Gate & Talkatora Rd",
      reports: 6,
      ageHours: 20,
      deadlineOffsetHours: -8,
      escalation: 3,
      reopenCount: 1,
      reporterId: "usr-cit-1",
      officerId: "usr-off-1",
      beforePhoto: sampleBeforePothole,
      afterPhoto: null,
    },
  ];

  // Generate 19 additional varied tickets across Central Delhi for total = 25 seeded tickets
  const extraStreets = [
    ["KG Marg & Tolstoy Lane", 28.6285, 77.2212],
    ["Mandir Marg Crossing", 28.6334, 77.2048],
    ["Paharganj Main Bazaar", 28.6416, 77.2145],
    ["Panchkuian Road & Metro Pillar 18", 28.6371, 77.2089],
    ["DDU Marg & ITO Crossing", 28.6311, 77.2352],
    ["Connaught Circus Block B", 28.6331, 77.2195],
    ["Parliament Street Circle", 28.6269, 77.2156],
    ["Asaf Ali Road Gate", 28.6398, 77.2274],
    ["Ajmeri Gate Chowk", 28.6422, 77.2219],
    ["Sikandra Road Corner", 28.6246, 77.2314],
    ["Pragati Maidan Gate 4", 28.6189, 77.2412],
    ["Bhagwan Das Road", 28.6224, 77.2339],
    ["Tilak Marg Crossing", 28.6194, 77.2286],
    ["Pusa Road Roundabout", 28.6419, 77.1965],
    ["Karol Bagh Metro Gate 1", 28.6441, 77.1892],
    ["Jhandewalan Mandir Rd", 28.6448, 77.2038],
    ["Shankar Market Lane", 28.6341, 77.2206],
    ["Raisina Road Corner", 28.6184, 77.2111],
    ["Gole Market Circle", 28.6336, 77.2072],
  ] as const;

  const extraTypes: IssueType[] = [
    "pothole",
    "garbage",
    "streetlight",
    "water_leak",
    "drain",
    "other",
  ];
  const extraStatuses: TicketLifecycleStatus[] = [
    "citizen_verified",
    "citizen_verified",
    "citizen_verified",
    "fixed",
    "in_progress",
    "assigned",
    "reopened",
    "submitted",
    "citizen_verified",
    "citizen_verified",
    "citizen_verified",
    "citizen_verified",
    "in_progress",
    "citizen_verified",
    "assigned",
    "citizen_verified",
    "reopened",
    "citizen_verified",
    "fixed",
  ];

  for (let i = 0; i < extraStreets.length; i++) {
    const [addr, lat, lng] = extraStreets[i];
    const tType = extraTypes[i % extraTypes.length];
    const st = extraStatuses[i];
    const ageH = 8 + i * 3;
    const slaH = SLA_ROUTING_TABLE[tType].slaHours;
    const isOverdue = st !== "citizen_verified" && st !== "fixed" && ageH > slaH;
    const esc = isOverdue ? Math.min(3, Math.ceil((ageH - slaH) / 8)) : 0;
    const beforeImg =
      tType === "streetlight"
        ? sampleTransformer
        : tType === "drain" || tType === "water_leak"
        ? sampleDrain
        : sampleBeforePothole;

    specs.push({
      code: `TK-${7940 - i * 3}`,
      type: tType,
      title:
        tType === "pothole"
          ? "Asphalt Cavity & Curb Split"
          : tType === "garbage"
          ? "Overflowing Commercial Skip"
          : tType === "streetlight"
          ? "Darkened Pedestrian Pole"
          : tType === "water_leak"
          ? "Hydrant Collar Leak"
          : tType === "drain"
          ? "Backed-Up Curb Inlet"
          : "Damaged Guardrail Segment",
      desc: `Field-reported ${tType.replace("_", " ")} hazard at ${addr} requiring municipal crew verification.`,
      severity: ((i % 4) + 2) as number,
      confidence: 86 + (i % 13),
      sensitive: i % 4 === 0,
      status: st,
      lat,
      lng,
      address: addr,
      reports: 1 + (i % 4),
      ageHours: ageH,
      deadlineOffsetHours: slaH - ageH,
      escalation: esc,
      reopenCount: st === "reopened" ? 1 : 0,
      reporterId: i % 2 === 0 ? "usr-cit-1" : "usr-cit-2",
      officerId:
        st === "submitted"
          ? null
          : tType === "streetlight"
          ? "usr-off-2"
          : tType === "water_leak" || tType === "drain"
          ? "usr-off-3"
          : "usr-off-1",
      beforePhoto: beforeImg,
      afterPhoto:
        st === "citizen_verified" || st === "fixed" ? sampleAfterRoad : null,
      verifiedHoursAfterCreate: st === "citizen_verified" ? Math.max(2, slaH - 2) : undefined,
    });
  }

  const insertTicket = db.prepare(`
    INSERT INTO tickets (
      id, code, ward, issue_type, title, short_description, complaint_draft, ai_reason,
      severity, confidence, sensitive_site_visible, status, department_id,
      assigned_officer_id, reporter_id, lat, lng, address, reports_count,
      priority_score, escalation_level, reopen_count, before_photo_url, after_photo_url,
      ai_verify_same_place, ai_verify_repaired, ai_verify_confidence, ai_verify_reason,
      deadline_at, created_at, updated_at, verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertReport = db.prepare(`
    INSERT INTO ticket_reports (id, ticket_id, reporter_id, reporter_phone, note, photo_url, lat, lng, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertPhoto = db.prepare(`
    INSERT INTO photos (id, ticket_id, kind, url, uploaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertEvent = db.prepare(`
    INSERT INTO status_events (id, ticket_id, from_status, to_status, actor_id, actor_label, note, audit_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertNotif = db.prepare(`
    INSERT INTO notifications (id, user_id, ticket_id, channel, title, message, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const s of specs) {
    const id = `tkt-${s.code.toLowerCase()}`;
    const dept = SLA_ROUTING_TABLE[s.type];
    const createdAt = hoursAgo(s.ageHours);
    const deadlineAt = hoursFromNow(s.deadlineOffsetHours);
    const isOverdue =
      s.deadlineOffsetHours < 0 &&
      s.status !== "citizen_verified" &&
      s.status !== "fixed";
    const priority = computePriorityScore({
      severity: s.severity,
      reportsCount: s.reports,
      sensitiveSiteVisible: s.sensitive,
      isOverdue,
    });

    const draft = [
      `To: ${dept.departmentName} — Ward 7 Operations`,
      `Subject: Formal Civic Hazard Dispatch (${s.code}) at ${s.address}`,
      `Assessment: ${s.desc} Severity ${s.severity}/5 (${s.reports} citizen reports).`,
      `Action Requested: Dispatch crew within ${dept.slaHours}h SLA window and upload after-repair proof.`,
    ].join("\n");

    const verifiedAt =
      s.status === "citizen_verified"
        ? new Date(
            Date.parse(createdAt) + (s.verifiedHoursAfterCreate ?? 4) * 3600_000
          ).toISOString()
        : null;

    const aiVerifySamePlace = s.afterPhoto ? 1 : null;
    const aiVerifyRepaired = s.afterPhoto ? 1 : null;
    const aiVerifyConf = s.afterPhoto ? 97 : null;
    const aiVerifyReason = s.afterPhoto
      ? "Before and after street geometry align; surface defect eliminated with flush compaction."
      : null;

    insertTicket.run(
      id,
      s.code,
      "Ward 7 - Central Delhi",
      s.type,
      s.title,
      s.desc,
      draft,
      `Visual analysis detected ${s.type.replace("_", " ")} anomaly with ${s.confidence}% confidence.`,
      s.severity,
      s.confidence,
      s.sensitive ? 1 : 0,
      s.status,
      dept.departmentId,
      s.officerId,
      s.reporterId,
      s.lat,
      s.lng,
      s.address,
      s.reports,
      priority,
      s.escalation,
      s.reopenCount,
      s.beforePhoto,
      s.afterPhoto,
      aiVerifySamePlace,
      aiVerifyRepaired,
      aiVerifyConf,
      aiVerifyReason,
      deadlineAt,
      createdAt,
      hoursAgo(Math.max(0.2, s.ageHours - 1)),
      verifiedAt
    );

    insertReport.run(
      `rep-${s.code}-1`,
      id,
      s.reporterId,
      s.reporterId === "usr-cit-1" ? "+919811010402" : "+919811010814",
      s.desc,
      s.beforePhoto,
      s.lat,
      s.lng,
      createdAt
    );

    insertPhoto.run(
      `pho-${s.code}-before`,
      id,
      "before",
      s.beforePhoto,
      s.reporterId,
      createdAt
    );

    if (s.afterPhoto) {
      insertPhoto.run(
        `pho-${s.code}-after`,
        id,
        "after",
        s.afterPhoto,
        s.officerId || "usr-off-1",
        hoursAgo(1)
      );
    }

    insertEvent.run(
      `evt-${s.code}-1`,
      id,
      null,
      "submitted",
      s.reporterId,
      "Citizen Report",
      `Submitted with ${s.confidence}% vision confidence at ${s.address}.`,
      makeHash(`${id}-submitted`),
      createdAt
    );

    if (s.status !== "submitted") {
      insertEvent.run(
        `evt-${s.code}-2`,
        id,
        "submitted",
        "assigned",
        "system-sla",
        dept.departmentName,
        `Auto-routed to ${dept.departmentName} (${dept.slaHours}h SLA).`,
        makeHash(`${id}-assigned`),
        hoursAgo(Math.max(0.5, s.ageHours - 0.2))
      );
    }

    if (
      s.status === "in_progress" ||
      s.status === "fixed" ||
      s.status === "citizen_verified" ||
      s.status === "reopened"
    ) {
      insertEvent.run(
        `evt-${s.code}-3`,
        id,
        "assigned",
        "in_progress",
        s.officerId || "usr-off-1",
        "Field Crew Dispatched",
        "Crew arrived on site and initiated repair protocol.",
        makeHash(`${id}-progress`),
        hoursAgo(Math.max(0.4, s.ageHours - 0.5))
      );
    }

    if (s.status === "fixed" || s.status === "citizen_verified") {
      insertEvent.run(
        `evt-${s.code}-4`,
        id,
        "in_progress",
        "fixed",
        s.officerId || "usr-off-1",
        "After-Repair Proof Uploaded",
        "After-repair photo uploaded and cleared by Dual-AI comparator (97% match). Pending citizen confirmation.",
        makeHash(`${id}-fixed`),
        hoursAgo(0.5)
      );
    }

    if (s.status === "citizen_verified" && verifiedAt) {
      insertEvent.run(
        `evt-${s.code}-5`,
        id,
        "fixed",
        "citizen_verified",
        s.reporterId,
        "Citizen Consensus Sealed",
        "Reporting citizen confirmed repair completion.",
        makeHash(`${id}-verified`),
        verifiedAt
      );
    }

    if (s.status === "reopened") {
      insertEvent.run(
        `evt-${s.code}-4r`,
        id,
        "fixed",
        "reopened",
        s.reporterId,
        "Citizen Reopened",
        "Resident flagged incomplete curb patch; SLA deadline reset.",
        makeHash(`${id}-reopened`),
        hoursAgo(1.2)
      );
    }
  }

  // Initial notifications
  insertNotif.run(
    "notif-seed-1",
    "usr-cit-1",
    "tkt-cl-9481",
    "console",
    "Repair Ready for Your Confirmation",
    "CL-9481 (Janpath Marg & Outer Circle) has an after-repair photo awaiting your confirm/reopen decision.",
    0,
    hoursAgo(0.3)
  );
  insertNotif.run(
    "notif-seed-2",
    "usr-cit-1",
    "tkt-tk-7980",
    "console",
    "Level 2 Escalation Alert",
    "TK-7980 (Baba Kharak Singh Marg Sub-Station) exceeded SLA window and escalated to Level 2.",
    0,
    hoursAgo(0.8)
  );
  insertNotif.run(
    "notif-seed-3",
    "usr-cit-1",
    "tkt-tk-8021",
    "console",
    "50m Spatial Merge Boosted Priority",
    "TK-8021 merged 3 neighbor reports into a single Water & Drainage Authority work order.",
    0,
    hoursAgo(1.5)
  );
}
