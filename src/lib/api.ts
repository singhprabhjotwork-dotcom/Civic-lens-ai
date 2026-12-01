const MUTATION_HEADERS: Record<string, string> = {
  "Content-Type": "application/json",
  "X-Requested-With": "CivicLensApp",
};

export async function apiJson<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const isMutation =
    options.method && !["GET", "HEAD", "OPTIONS"].includes(options.method);
  const res = await fetch(url, {
    credentials: "include",
    ...options,
    headers: {
      ...(isMutation ? MUTATION_HEADERS : {}),
      ...(options.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string } | string;
  } & T;

  if (!res.ok) {
    const errMsg =
      typeof data.error === "string"
        ? data.error
        : data.error?.message || `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data;
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso);
  const mins = Math.max(1, Math.floor(diffMs / 60_000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function formatSlaCountdown(deadlineIso: string, status: string): string {
  if (status === "citizen_verified") return "Verified";
  if (status === "fixed") return "Verify Ready";
  const diffMs = Date.parse(deadlineIso) - Date.now();
  const mins = Math.round(diffMs / 60_000);
  if (mins <= 0) {
    const overdueHrs = Math.max(1, Math.round(Math.abs(mins) / 60));
    return `Overdue ${overdueHrs}h`;
  }
  if (mins < 60) return `${mins}m left`;
  return `${Math.round(mins / 60)}h left`;
}

export function statusDisplayLabel(status: string): string {
  switch (status) {
    case "submitted":
      return "Submitted";
    case "assigned":
      return "Assigned";
    case "in_progress":
      return "In Progress";
    case "fixed":
      return "Awaiting Citizen";
    case "citizen_verified":
      return "Citizen Verified";
    case "reopened":
      return "Reopened";
    default:
      return status;
  }
}

export function issueTypeLabel(t: string): string {
  switch (t) {
    case "pothole":
      return "Pothole & Roadway";
    case "garbage":
      return "Sanitation & Dumping";
    case "streetlight":
      return "Streetlight & Electrical";
    case "water_leak":
      return "Water Main Leak";
    case "drain":
      return "Stormwater & Drain";
    default:
      return "Other Infrastructure";
  }
}

export function formatIndianDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(new Date(ms));
}

export function formatIndianRupee(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}
