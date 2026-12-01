export type ViewPath =
  | "overview-and-landing"
  | "citizen-portal-and-dashboard"
  | "ai-camera-studio"
  | "complaint-generator-and-sla-routing"
  | "live-civic-gis-map"
  | "ticket-tracker-and-timeline"
  | "ai-verification-studio"
  | "authority-operations-and-escalation"
  | "admin-dashboard";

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

export interface SessionUser {
  id: string;
  phone: string;
  name: string;
  role: UserRole;
  departmentId: string | null;
  city?: string;
}

export interface ApiTicket {
  id: string;
  code: string;
  ward: string;
  city?: string;
  remarks?: string;
  issueType: IssueType;
  title: string;
  shortDescription: string;
  complaintDraft: string;
  aiReason: string;
  severity: number;
  confidence: number;
  sensitiveSiteVisible: boolean;
  status: TicketLifecycleStatus;
  departmentId: string;
  departmentName: string;
  assignedOfficerId: string | null;
  assignedOfficerName: string | null;
  reporterId: string;
  reporterName: string;
  lat: number;
  lng: number;
  address: string;
  reportsCount: number;
  priorityScore: number;
  isOverdue: boolean;
  escalationLevel: number;
  reopenCount: number;
  beforePhotoUrl: string;
  afterPhotoUrl: string | null;
  aiVerify: {
    samePlace: boolean;
    isRepaired: boolean;
    confidence: number;
    reason: string;
  } | null;
  deadlineAt: string;
  createdAt: string;
  updatedAt: string;
  verifiedAt: string | null;
}

export interface AdminUserItem {
  id: string;
  phone: string;
  name: string;
  role: UserRole;
  departmentId: string | null;
  departmentName: string | null;
  isSuspended: boolean;
  city: string;
  createdAt: string;
  ticketsReported: number;
  ticketsAssigned: number;
  isPrimarySuperAdmin: boolean;
}

export interface AdminDepartmentItem {
  id: string;
  name: string;
  ward: string;
  headOfficerId: string | null;
  slaTargetHours: number;
  totalTickets: number;
  openTickets: number;
  officersCount: number;
}

export interface AdminOverviewPayload {
  stats: {
    totalCitizens: number;
    totalOfficers: number;
    totalAdmins: number;
    suspendedUsers: number;
    totalDepartments: number;
    totalComplaints: number;
    pendingComplaints: number;
    resolvedComplaints: number;
    highPriorityComplaints: number;
    overdueComplaints: number;
  };
  byPriority: Array<{ level: string; count: number }>;
  byCity: Array<{ city: string; count: number }>;
  auditLogs: Array<{
    id: string;
    actorName: string;
    actorPhoneMasked: string;
    action: string;
    targetType: string;
    targetId: string;
    details: string;
    createdAt: string;
  }>;
  recentEvents: Array<{
    id: string;
    ticketId: string;
    toStatus: string;
    actorLabel: string;
    note: string;
    createdAt: string;
  }>;
}

export interface TicketEventItem {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actorId: string;
  actorLabel: string;
  note: string;
  auditHash: string;
  createdAt: string;
}

export interface TicketReportItem {
  id: string;
  reporterId: string;
  reporterPhoneMasked: string;
  note: string;
  photoUrl: string;
  lat: number;
  lng: number;
  createdAt: string;
}

export interface DepartmentScoreItem {
  rank: number;
  departmentId: string;
  departmentName: string;
  ward: string;
  slaTargetHours: number;
  totalTickets: number;
  verifiedCount: number;
  resolvedOrFixedCount: number;
  verifiedFixRate: number;
  medianHoursToFix: number;
  overdueCount: number;
  reopenRate: number;
  compositeScore: number;
}

export interface AnalyticsPayload {
  totals: {
    totalTickets: number;
    totalReportsMerged: number;
    overdueCount: number;
    verifiedCount: number;
    awaitingCitizenCount: number;
    escalatedCount: number;
  };
  byStatus: Array<{ status: string; count: number }>;
  byType: Array<{ type: string; count: number }>;
  officers: Array<{
    id: string;
    name: string;
    role: string;
    departmentId: string | null;
  }>;
}

export interface ApiNotification {
  id: string;
  userId: string;
  ticketId: string | null;
  channel: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface VisionDraftPayload {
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
  departmentId: string;
  departmentName: string;
  slaHours: number;
  lat: number;
  lng: number;
  address: string;
  photoPreviewUrl: string;
  photoBase64?: string;
  mimeType?: string;
  nearbyMatch?: {
    id: string;
    code: string;
    address: string;
    distanceMeters: number;
  } | null;
}
