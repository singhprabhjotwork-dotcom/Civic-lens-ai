import React, { useMemo, useState } from "react";
import { motion } from "motion/react";
import { LOCAL_ASSETS } from "../data/initialData";
import {
  ApiTicket,
  IssueType,
  SessionUser,
  ViewPath,
  VisionDraftPayload,
} from "../types/civic";
import { apiJson, issueTypeLabel } from "../lib/api";
import { DetectedLocation } from "../lib/geo";

interface ComplaintGeneratorViewProps {
  currentUser: SessionUser | null;
  tickets: ApiTicket[];
  prefill: VisionDraftPayload | null;
  detectedLoc?: DetectedLocation | null;
  activeWardLabel?: string;
  onOpenAuth: () => void;
  onTicketSubmitted: (ticket: ApiTicket, merged: boolean) => void;
  onNavigate: (path: ViewPath, ticketId?: string) => void;
}

const INDIAN_CITIES = [
  "New Delhi",
  "Faridabad",
  "Gurugram",
  "Noida",
  "Jaipur",
  "Chandigarh",
  "Mumbai",
  "Bengaluru",
  "Other",
];

const SLA_TABLE: Record<
  IssueType,
  { departmentName: string; slaHours: number }
> = {
  pothole: { departmentName: "Public Works & Roads", slaHours: 12 },
  garbage: { departmentName: "Sanitation & Solid Waste", slaHours: 8 },
  streetlight: { departmentName: "Street Lighting & Electrical", slaHours: 6 },
  water_leak: { departmentName: "Water & Drainage Authority", slaHours: 4 },
  drain: { departmentName: "Water & Drainage Authority", slaHours: 6 },
  other: { departmentName: "Public Works & Roads", slaHours: 24 },
};

function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const ComplaintGeneratorView: React.FC<ComplaintGeneratorViewProps> = ({
  currentUser,
  tickets,
  prefill,
  detectedLoc,
  activeWardLabel,
  onOpenAuth,
  onTicketSubmitted,
  onNavigate,
}) => {
  const [issueType, setIssueType] = useState<IssueType>(
    prefill?.issueType || "pothole"
  );
  const [title, setTitle] = useState(
    prefill?.title || "Pothole & Roadway Hazard"
  );
  const [city, setCity] = useState<string>(
    detectedLoc?.city && INDIAN_CITIES.includes(detectedLoc.city)
      ? detectedLoc.city
      : detectedLoc?.city || "New Delhi"
  );
  const [ward, setWard] = useState<string>(
    activeWardLabel || detectedLoc?.wardLabel || "Ward 7 - Central Delhi"
  );
  const [pincode, setPincode] = useState<string>("");
  const [address, setAddress] = useState(
    prefill?.address || "Janpath Marg & Outer Circle, Connaught Place"
  );
  const [lat, setLat] = useState<number>(
    prefill?.lat || detectedLoc?.lat || 28.6315
  );
  const [lng, setLng] = useState<number>(
    prefill?.lng || detectedLoc?.lng || 77.2167
  );
  const [severity, setSeverity] = useState<number>(prefill?.severity || 4);
  const [sensitiveSite, setSensitiveSite] = useState<boolean>(
    prefill?.sensitiveSiteVisible || false
  );
  const [shortDesc, setShortDesc] = useState(
    prefill?.shortDescription ||
      "Street-level infrastructure defect obstructing vehicle and pedestrian traffic."
  );
  const [complaintDraft, setComplaintDraft] = useState(
    prefill?.complaintDraft ||
      `To: Public Works & Roads — Municipal Operations\nSubject: Citizen Hazard Report\nAssessment: Deep roadway defect posing safety hazard to commuters.\nAction Requested: Dispatch field crew within SLA window and upload after-repair proof.`
  );

  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    ticket: ApiTicket;
    merged: boolean;
    distanceMeters: number | null;
  } | null>(null);

  const sla = SLA_TABLE[issueType];

  const duplicateCandidate = useMemo(() => {
    for (const t of tickets) {
      if (t.status === "citizen_verified") continue;
      if (t.issueType !== issueType) continue;
      const dist = haversineMeters(lat, lng, t.lat, t.lng);
      if (dist <= 50) {
        return { ticket: t, distanceMeters: Math.round(dist) };
      }
    }
    return null;
  }, [tickets, issueType, lat, lng]);

  const predictedPriority =
    severity * 10 +
    (duplicateCandidate ? duplicateCandidate.ticket.reportsCount + 1 : 1) * 3 +
    (sensitiveSite ? 15 : 0);

  const submitComplaint = async () => {
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    const cleanPin = pincode.replace(/\D/g, "").slice(0, 6);
    if (pincode.trim() && cleanPin.length !== 6) {
      setSubmitErr("Please enter a valid 6-digit Indian PIN code or leave it blank.");
      return;
    }
    setSubmitting(true);
    setSubmitErr(null);
    try {
      const fullAddress =
        cleanPin && !address.includes(cleanPin)
          ? `${address.trim()}, PIN ${cleanPin}`
          : address.trim();
      const res = await apiJson<{
        merged: boolean;
        distanceMeters: number | null;
        ticket: ApiTicket;
      }>("/api/tickets", {
        method: "POST",
        body: JSON.stringify({
          issueType,
          title: title.trim(),
          shortDescription: shortDesc.trim(),
          complaintDraft: complaintDraft.trim(),
          aiReason: prefill?.reason || "Submitted via Complaint Generator.",
          severity,
          confidence: prefill?.confidence || 90,
          sensitiveSiteVisible: sensitiveSite,
          lat: Number.isFinite(lat) ? lat : 28.6315,
          lng: Number.isFinite(lng) ? lng : 77.2167,
          address: fullAddress,
          ward: ward.trim() || "Ward 7 - Central Delhi",
          city: city.trim() || "New Delhi",
          photoBase64: prefill?.photoBase64,
          mimeType: prefill?.mimeType,
          existingPhotoUrl:
            prefill?.photoPreviewUrl || LOCAL_ASSETS.potholeBefore,
        }),
      });
      setSubmittedResult(res);
      onTicketSubmitted(res.ticket, res.merged);
    } catch (err) {
      setSubmitErr(
        err instanceof Error
          ? err.message
          : "Could not submit report. Your form inputs have been preserved."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitComplaint();
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-8"
    >
      <div>
        <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
          Formal Dispatch &amp; 50-Meter Merge Preview
        </span>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
          Complaint Generator
        </h1>
        <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
          Review and edit the formal 4-line municipal complaint, confirm
          department routing and SLA deadline, and check for open reports within
          50 meters before submitting.
        </p>
      </div>

      {!currentUser && (
        <div className="p-4 rounded-xl bg-primary/15 border border-primary/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-xs text-on-surface">
            Sign in with Phone Verification to attach your verified identity to
            this complaint.
          </span>
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-4 py-2 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold whitespace-nowrap w-fit"
          >
            Verify Phone Now
          </button>
        </div>
      )}

      {submittedResult && (
        <div className="p-5 rounded-2xl bg-tertiary-container/20 border border-tertiary/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-tertiary">
              {submittedResult.merged
                ? `Merged into Existing Ticket ${submittedResult.ticket.code} (${submittedResult.distanceMeters}m away)`
                : `New Ticket ${submittedResult.ticket.code} Created & Routed`}
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Department: {submittedResult.ticket.departmentName} • Priority Score{" "}
              {submittedResult.ticket.priorityScore} •{" "}
              {submittedResult.ticket.reportsCount} report(s)
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  "ticket-tracker-and-timeline",
                  submittedResult.ticket.id
                )
              }
              className="px-4 py-2 rounded-xl bg-tertiary text-on-tertiary text-xs font-semibold whitespace-nowrap"
            >
              Track Complaint
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigate("live-civic-gis-map", submittedResult.ticket.id)
              }
              className="px-4 py-2 rounded-xl bg-surface-container-high text-on-surface text-xs font-semibold whitespace-nowrap"
            >
              View on Map
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Issue Category
              </label>
              <select
                value={issueType}
                onChange={(e) => setIssueType(e.target.value as IssueType)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface"
              >
                {(Object.keys(SLA_TABLE) as IssueType[]).map((t) => (
                  <option key={t} value={t}>
                    {issueTypeLabel(t)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Short Title
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                City / Municipality
              </label>
              <select
                value={INDIAN_CITIES.includes(city) ? city : "Other"}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface"
              >
                {INDIAN_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Municipal Ward / Zone
              </label>
              <input
                type="text"
                value={ward}
                onChange={(e) => setWard(e.target.value)}
                placeholder="e.g. Ward 7 - Central Delhi"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                PIN Code (Optional)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={pincode}
                onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
                placeholder="e.g. 110001"
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm font-mono text-on-surface"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Street Address
              </label>
              <input
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Latitude
              </label>
              <input
                type="number"
                step="0.00001"
                value={lat}
                onChange={(e) => setLat(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm font-mono text-on-surface"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Longitude
              </label>
              <input
                type="number"
                step="0.00001"
                value={lng}
                onChange={(e) => setLng(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm font-mono text-on-surface"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <div className="flex justify-between text-xs text-on-surface-variant mb-1.5">
                <span>Severity (1-5)</span>
                <span className="font-mono font-bold text-secondary tabular-nums">
                  {severity} / 5
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={5}
                step={1}
                value={severity}
                onChange={(e) => setSeverity(Number(e.target.value))}
                className="w-full accent-[#a078ff]"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-on-surface cursor-pointer pt-3 sm:pt-0">
              <input
                type="checkbox"
                checked={sensitiveSite}
                onChange={(e) => setSensitiveSite(e.target.checked)}
                className="w-4 h-4 accent-[#a078ff]"
              />
              <span>School or hospital visible (+15 priority bonus)</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
              Short Field Summary
            </label>
            <input
              type="text"
              required
              value={shortDesc}
              onChange={(e) => setShortDesc(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
              Editable Formal 4-Line Complaint Draft
            </label>
            <textarea
              rows={5}
              required
              value={complaintDraft}
              onChange={(e) => setComplaintDraft(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm font-mono text-on-surface resize-none"
            />
          </div>

          {submitErr && (
            <div className="p-3.5 rounded-xl bg-error-container/30 border border-error/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-error">
              <span>{submitErr}</span>
              <button
                type="button"
                disabled={submitting}
                onClick={submitComplaint}
                className="px-3 py-1.5 rounded-lg bg-error text-on-error font-semibold whitespace-nowrap w-fit"
              >
                Retry Submit
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-4 pt-2">
            <div className="text-xs text-on-surface-variant">
              Computed Priority Score:{" "}
              <strong className="font-mono text-primary tabular-nums">
                {predictedPriority} pts
              </strong>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-3 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary text-sm font-semibold hover:brightness-110 disabled:opacity-50 transition-all whitespace-nowrap"
            >
              {submitting
                ? "Submitting..."
                : duplicateCandidate
                ? `Submit & Merge into ${duplicateCandidate.ticket.code}`
                : "Submit Civic Complaint"}
            </button>
          </div>
        </form>

        {/* Right: Department Routing & Duplicate Merge Notice */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
              50-Meter Duplicate Detection
            </span>

            {duplicateCandidate ? (
              <div className="p-4 rounded-xl bg-secondary-container/20 border border-secondary/40 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-secondary">
                    MATCH: {duplicateCandidate.ticket.code}
                  </span>
                  <span className="text-xs font-mono text-on-surface-variant tabular-nums">
                    {duplicateCandidate.distanceMeters}m away
                  </span>
                </div>
                <p className="text-sm font-semibold text-on-surface">
                  {duplicateCandidate.ticket.title} —{" "}
                  {duplicateCandidate.ticket.address}
                </p>
                <p className="text-xs text-on-surface-variant leading-relaxed">
                  An open report of the same type already exists within 50
                  meters. Submitting will automatically merge your photo and
                  increase the cluster priority score from{" "}
                  {duplicateCandidate.ticket.priorityScore} to{" "}
                  {duplicateCandidate.ticket.priorityScore + 3}+.
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-surface-container-lowest text-xs text-on-surface-variant">
                No open {issueTypeLabel(issueType)} tickets found within 50
                meters of ({lat.toFixed(4)}, {lng.toFixed(4)}). Submitting will
                open a new ticket.
              </div>
            )}
          </div>

          <div className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3">
            <h3 className="font-display text-lg font-semibold text-on-surface">
              Department &amp; Deadline Preview
            </h3>
            <div className="p-4 rounded-xl bg-surface-container-lowest space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-outline">Routed Department</span>
                <span className="font-semibold text-primary">
                  {sla.departmentName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-outline">Repair Deadline</span>
                <span className="font-mono font-bold text-tertiary tabular-nums">
                  {sla.slaHours} Hours from Submit
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-outline">Escalation Schedule</span>
                <span className="text-on-surface">
                  L1 → L2 → L3 Senior Officers
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
};
