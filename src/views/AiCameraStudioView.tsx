import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { IssueType, VisionDraftPayload } from "../types/civic";
import { LeafletMap } from "../components/LeafletMap";
import { issueTypeLabel } from "../lib/api";
import {
  detectCurrentLocation,
  DetectedLocation,
  INDIAN_HUB_CITIES,
  searchIndiaLocations,
  SearchGeoResult,
} from "../lib/geo";

interface AiCameraStudioViewProps {
  onSendToComplaint: (draft: VisionDraftPayload) => void;
  userLocation?: { lat: number; lng: number; accuracyMeters?: number | null } | null;
  detectedLoc?: DetectedLocation | null;
  onLocationResolved?: (loc: DetectedLocation) => void;
}

const DEFAULT_PIN = { lat: 28.6315, lng: 77.2167 };
const DEFAULT_ADDRESS = "Janpath Marg & Outer Circle, Connaught Place";

const MANUAL_TYPES: IssueType[] = [
  "pothole",
  "garbage",
  "streetlight",
  "water_leak",
  "drain",
  "other",
];

export const AiCameraStudioView: React.FC<AiCameraStudioViewProps> = ({
  onSendToComplaint,
  userLocation = null,
  detectedLoc = null,
  onLocationResolved,
}) => {
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [uploadedBase64, setUploadedBase64] = useState<string | null>(null);
  const [uploadedMime, setUploadedMime] = useState<string>("image/jpeg");

  const [pin, setPin] = useState<{ lat: number; lng: number }>({
    lat: userLocation?.lat ?? DEFAULT_PIN.lat,
    lng: userLocation?.lng ?? DEFAULT_PIN.lng,
  });
  const [address, setAddress] = useState(
    detectedLoc?.address || DEFAULT_ADDRESS
  );
  const [notes, setNotes] = useState(
    "Street hazard observed near pedestrian crossing."
  );
  const [geoStatus, setGeoStatus] = useState<string | null>(
    detectedLoc?.statusMessage || null
  );
  const [gpsBlocked, setGpsBlocked] = useState<boolean>(
    Boolean(detectedLoc?.gpsBlockedInFrame)
  );
  const [locating, setLocating] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchGeoResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [centerSeq, setCenterSeq] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const userTouchedPinRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressLog, setProgressLog] = useState<string[]>([]);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [result, setResult] = useState<VisionDraftPayload | null>(null);

  // Manual fallback state when AI vision degrades or confidence < 50
  const [manualType, setManualType] = useState<IssueType>("pothole");
  const [manualSeverity, setManualSeverity] = useState<number>(3);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (
      detectedLoc &&
      !userTouchedPinRef.current &&
      (detectedLoc.source === "gps" || detectedLoc.source === "network")
    ) {
      setPin({ lat: detectedLoc.lat, lng: detectedLoc.lng });
      setAddress(detectedLoc.address);
      setGeoStatus(detectedLoc.statusMessage);
      setGpsBlocked(Boolean(detectedLoc.gpsBlockedInFrame));
    }
  }, [detectedLoc]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
  };

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Camera capture is unavailable in this browser. Please upload a photo from your device."
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 60);
    } catch {
      setCameraError(
        "Camera access was declined or unavailable. Please upload a photo from your device."
      );
    }
  };

  const captureCameraFrame = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    setUploadedPreview(dataUrl);
    setUploadedBase64(dataUrl);
    setUploadedMime("image/jpeg");
    setResult(null);
    stopCamera();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopCamera();
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setUploadedPreview(dataUrl);
      setUploadedBase64(dataUrl);
      setUploadedMime(file.type || "image/jpeg");
      setResult(null);
      setAnalysisError(null);
    };
    reader.readAsDataURL(file);
  };

  const handleLocateMe = async () => {
    setLocating(true);
    setGeoStatus("Detecting your current location (GPS & network fallback)...");
    try {
      const loc = await detectCurrentLocation();
      userTouchedPinRef.current = true;
      setPin({ lat: loc.lat, lng: loc.lng });
      setAddress(loc.address);
      setGeoStatus(loc.statusMessage);
      setGpsBlocked(Boolean(loc.gpsBlockedInFrame));
      setCenterSeq((prev) => ({
        lat: loc.lat,
        lng: loc.lng,
        zoom: loc.source === "gps" ? 16 : 14,
        seq: (prev?.seq || 0) + 1,
      }));
      onLocationResolved?.(loc);
    } finally {
      setLocating(false);
    }
  };

  const handleIndiaSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim().length < 2) return;
    setSearching(true);
    try {
      const res = await searchIndiaLocations(searchQuery);
      setSearchResults(res);
      if (res.length === 0) {
        setGeoStatus("No Indian location matched that query. Try a city, road, or 6-digit PIN code.");
      }
    } finally {
      setSearching(false);
    }
  };

  const handleStreamedAnalyze = async () => {
    if (!uploadedBase64) {
      setAnalysisError("Please capture or upload a street photo before running analysis.");
      return;
    }
    setAnalyzing(true);
    setAnalysisError(null);
    setProgressLog(["Connecting to Civic Vision pipeline..."]);

    try {
      const response = await fetch("/api/analyze-issue/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "CivicLensApp",
        },
        body: JSON.stringify({
          imageBase64: uploadedBase64,
          mimeType: uploadedMime,
          address,
          notes,
          lat: pin.lat,
          lng: pin.lng,
        }),
      });

      if (!response.ok || !response.body) {
        throw new Error(`Analysis failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const block of events) {
          const lines = block.split("\n");
          let eventType = "message";
          let dataRaw = "";
          for (const line of lines) {
            if (line.startsWith("event:")) eventType = line.slice(6).trim();
            if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          const payload = JSON.parse(dataRaw);
          if (eventType === "progress") {
            setProgressLog((prev) => [...prev, String(payload.label || "Processing...")]);
          } else if (eventType === "error") {
            throw new Error(String(payload.message || "Analysis error"));
          } else if (eventType === "result") {
            const draft: VisionDraftPayload = {
              ...payload,
              lat: pin.lat,
              lng: pin.lng,
              address,
              photoPreviewUrl: uploadedPreview || "",
              photoBase64: uploadedBase64 || undefined,
              mimeType: uploadedMime,
            };
            setResult(draft);
            if (draft.degraded) {
              setManualType(draft.issueType);
              setManualSeverity(draft.severity);
            }
          }
        }
      }
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : "Could not analyze photo."
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleProceed = () => {
    if (result && !result.degraded) {
      onSendToComplaint(result);
      return;
    }
    const slaMap: Record<
      IssueType,
      { id: string; name: string; hours: number }
    > = {
      pothole: { id: "dept-roads", name: "Public Works & Roads", hours: 12 },
      garbage: { id: "dept-sanitation", name: "Sanitation & Solid Waste", hours: 8 },
      streetlight: {
        id: "dept-electrical",
        name: "Street Lighting & Electrical",
        hours: 6,
      },
      water_leak: {
        id: "dept-water",
        name: "Water & Drainage Authority",
        hours: 4,
      },
      drain: { id: "dept-water", name: "Water & Drainage Authority", hours: 6 },
      other: { id: "dept-roads", name: "Public Works & Roads", hours: 24 },
    };
    const dept = slaMap[manualType];
    onSendToComplaint({
      issueType: manualType,
      title: issueTypeLabel(manualType),
      severity: manualSeverity,
      confidence: result?.confidence || 0,
      shortDescription: notes,
      reason: result?.reason || "Manual citizen classification.",
      complaintDraft:
        result?.complaintDraft ||
        `To: ${dept.name}\nSubject: Citizen Report at ${address}\nDetails: ${notes}\nAction Requested: Inspect and schedule repair within ${dept.hours}h SLA.`,
      sensitiveSiteVisible: result?.sensitiveSiteVisible || false,
      retakeRequired: false,
      degraded: true,
      departmentId: dept.id,
      departmentName: dept.name,
      slaHours: dept.hours,
      lat: pin.lat,
      lng: pin.lng,
      address,
      photoPreviewUrl: uploadedPreview || "",
      photoBase64: uploadedBase64 || undefined,
      mimeType: uploadedMime,
      nearbyMatch: result?.nearbyMatch || null,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col gap-8"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-tertiary">
            Field Capture &amp; Spatial Pin Selection
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-on-surface tracking-tight mt-1">
            AI Reporting Studio
          </h1>
          <p className="text-sm text-on-surface-variant mt-1 max-w-2xl">
            Take or upload a photo, place the draggable street pin, and stream
            automated classification, severity scoring, and sensitive-site checks.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {!cameraActive ? (
            <button
              type="button"
              onClick={startCamera}
              className="px-4 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-base text-secondary">
                videocam
              </span>
              <span>Open Camera</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={captureCameraFrame}
              className="px-4 py-2 rounded-xl bg-secondary-container text-on-secondary-container text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-base">camera</span>
              <span>Capture Photo</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-base text-primary">
              upload_file
            </span>
            <span>Upload Photo</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      </div>

      {cameraError && (
        <div className="p-3.5 rounded-xl bg-error-container/30 border border-error/40 text-xs text-error">
          {cameraError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Photo + Draggable Map Pin (7 cols) */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          <div className="p-4 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            <div className="relative w-full h-72 sm:h-80 rounded-xl overflow-hidden bg-surface-container-lowest border border-outline-variant/25">
              {cameraActive ? (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              ) : uploadedPreview ? (
                <img
                  src={uploadedPreview}
                  alt="Civic issue inspection photo"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <span className="material-symbols-outlined text-4xl text-primary">
                    add_a_photo
                  </span>
                  <div>
                    <div className="font-display text-base font-semibold text-on-surface">
                      Capture or Upload Issue Photo
                    </div>
                    <p className="text-xs text-on-surface-variant mt-1 max-w-sm">
                      Take a photo with your camera or upload an image from your device to run automated severity &amp; hazard detection.
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={startCamera}
                      className="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-semibold text-on-surface"
                    >
                      Open Camera
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3.5 py-2 rounded-xl bg-primary-container text-on-primary-container text-xs font-semibold"
                    >
                      Upload Photo
                    </button>
                  </div>
                </div>
              )}
              <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-surface-container-lowest/85 text-[11px] font-mono text-tertiary">
                GPS: {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
              </div>
            </div>
          </div>

          {/* Draggable GPS Pin Map */}
          <div className="p-4 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-on-surface">
                  India Location Pin (GPS, Search, or Drag Pin)
                </h2>
                <p className="text-xs text-outline">
                  Used for 50-meter spatial duplicate detection across Indian wards
                </p>
              </div>
              <button
                type="button"
                disabled={locating}
                onClick={handleLocateMe}
                className="px-3 py-1.5 rounded-lg bg-primary/20 text-primary text-xs font-semibold hover:bg-primary/30 disabled:opacity-60 transition-colors flex items-center gap-1"
              >
                <span className={`material-symbols-outlined text-sm ${locating ? "animate-spin" : ""}`}>
                  {locating ? "refresh" : "my_location"}
                </span>
                <span>{locating ? "Detecting..." : "Detect My Location"}</span>
              </button>
            </div>

            {/* India Address / PIN Search Bar */}
            <form onSubmit={handleIndiaSearch} className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Indian area, street, or 6-digit PIN code (e.g. 110001, Sector 17 Chandigarh)..."
                className="flex-1 px-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={searching}
                className="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-semibold text-on-surface whitespace-nowrap"
              >
                {searching ? "Searching..." : "Search India"}
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/30 divide-y divide-outline-variant/20 max-h-40 overflow-y-auto">
                {searchResults.map((r, i) => (
                  <button
                    key={`${r.lat}-${r.lng}-${i}`}
                    type="button"
                    onClick={() => {
                      setPin({ lat: r.lat, lng: r.lng });
                      setAddress(r.shortLabel);
                      setCenterSeq((prev) => ({
                        lat: r.lat,
                        lng: r.lng,
                        zoom: 16,
                        seq: (prev?.seq || 0) + 1,
                      }));
                      setGeoStatus(`Moved pin to ${r.wardLabel}`);
                      setSearchResults([]);
                    }}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-surface-container-high transition-colors flex items-center justify-between gap-2"
                  >
                    <span className="text-on-surface truncate">{r.label}</span>
                    <span className="text-[11px] font-mono text-tertiary shrink-0">
                      {r.postcode || r.city}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Quick Indian City Presets */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {INDIAN_HUB_CITIES.slice(0, 6).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setPin({ lat: c.lat, lng: c.lng });
                    setAddress(c.wardLabel);
                    setCenterSeq((prev) => ({
                      lat: c.lat,
                      lng: c.lng,
                      zoom: 15,
                      seq: (prev?.seq || 0) + 1,
                    }));
                    setGeoStatus(`Centered on ${c.wardLabel}`);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-surface-container hover:bg-surface-container-high text-[11px] text-on-surface-variant transition-colors"
                >
                  {c.name}
                </button>
              ))}
            </div>

            {geoStatus && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-tertiary">
                <span>{geoStatus}</span>
                {gpsBlocked && (
                  <a
                    href={typeof window !== "undefined" ? window.location.href : "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary font-semibold hover:underline whitespace-nowrap"
                  >
                    Open Full Tab for GPS ↗
                  </a>
                )}
              </div>
            )}
            <LeafletMap
              draggablePin={pin}
              onPinMove={(lat, lng) => {
                userTouchedPinRef.current = true;
                setPin({ lat, lng });
              }}
              onAddressResolved={(resolvedAddr, wardLabel) => {
                setAddress(resolvedAddr);
                setGeoStatus(`Pin updated • ${wardLabel}`);
              }}
              onDetectedLocation={(loc) => {
                userTouchedPinRef.current = true;
                setPin({ lat: loc.lat, lng: loc.lng });
                setAddress(loc.address);
                setGeoStatus(loc.statusMessage);
                setGpsBlocked(Boolean(loc.gpsBlockedInFrame));
                onLocationResolved?.(loc);
              }}
              userLocation={userLocation}
              centerOn={centerSeq}
              heightClass="h-64"
            />
          </div>
        </div>

        {/* Right: Streamed Analysis & Severity/Confidence Meters (5 cols) */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            <h2 className="font-display text-xl font-semibold text-on-surface">
              Incident Details
            </h2>
            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Street Address or Landmark
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                Citizen Notes
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-sm text-on-surface focus:outline-none focus:border-primary resize-none"
              />
            </div>

            <button
              type="button"
              disabled={analyzing || cameraActive}
              onClick={handleStreamedAnalyze}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-primary-container to-inverse-primary text-on-primary font-display text-base font-semibold hover:brightness-110 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
            >
              <span
                className={`material-symbols-outlined text-lg ${
                  analyzing ? "animate-spin" : ""
                }`}
              >
                {analyzing ? "refresh" : "auto_awesome"}
              </span>
              <span>
                {analyzing ? "Running Vision Analysis..." : "Analyze Issue Photo"}
              </span>
            </button>

            {progressLog.length > 0 && (
              <div className="p-3 rounded-xl bg-surface-container-lowest space-y-1 text-xs font-mono text-on-surface-variant">
                {progressLog.map((msg, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-tertiary">•</span>
                    <span>{msg}</span>
                  </div>
                ))}
              </div>
            )}

            {analysisError && (
              <div className="p-3 rounded-xl bg-error-container/30 border border-error/40 text-xs text-error">
                {analysisError}
              </div>
            )}
          </div>

          {/* Analysis Results / Meters / Manual Fallback */}
          <div className="p-6 rounded-2xl bg-surface-container-low shadow-xl flex flex-col gap-4">
            <h3 className="font-display text-lg font-semibold text-on-surface">
              Assessment &amp; Meters
            </h3>

            {result && result.retakeRequired && (
              <div className="p-4 rounded-xl bg-error-container/40 border border-error/40 text-xs text-error">
                <strong>Confidence below 50% ({result.confidence}%):</strong>{" "}
                Please retake or upload a clearer photo of the street defect, or
                select the category manually below.
              </div>
            )}

            {result && !result.degraded && (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-surface-container-lowest space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-outline">Issue Type</span>
                    <span className="font-semibold text-primary">
                      {issueTypeLabel(result.issueType)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-outline">Assigned Department</span>
                    <span className="font-semibold text-tertiary">
                      {result.departmentName} ({result.slaHours}h SLA)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-outline">School / Hospital Nearby</span>
                    <span className="font-semibold text-secondary">
                      {result.sensitiveSiteVisible ? "Yes (+15 Priority)" : "No"}
                    </span>
                  </div>
                </div>

                {/* Severity Meter */}
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-on-surface-variant">Severity Index</span>
                    <span className="font-mono font-bold text-secondary tabular-nums">
                      {result.severity} / 5
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-container-highest overflow-hidden">
                    <div
                      className="h-full bg-secondary rounded-full transition-all"
                      style={{ width: `${(result.severity / 5) * 100}%` }}
                    />
                  </div>
                </div>

                {/* Confidence Meter */}
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-on-surface-variant">
                      Vision Confidence
                    </span>
                    <span className="font-mono font-bold text-tertiary tabular-nums">
                      {result.confidence}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-container-highest overflow-hidden">
                    <div
                      className="h-full bg-tertiary rounded-full transition-all"
                      style={{ width: `${result.confidence}%` }}
                    />
                  </div>
                </div>

                <p className="text-xs text-on-surface-variant leading-relaxed">
                  {result.reason}
                </p>
              </div>
            )}

            {/* Graceful Manual Fallback (when no AI key or degraded or retake) */}
            {(!result || result.degraded || result.retakeRequired) && (
              <div className="space-y-3 pt-1">
                {result?.degraded && (
                  <p className="text-xs text-on-surface-variant">
                    {result.shortDescription}
                  </p>
                )}
                <div>
                  <label className="block text-xs font-medium text-on-surface-variant mb-1">
                    Manual Issue Category
                  </label>
                  <select
                    value={manualType}
                    onChange={(e) => setManualType(e.target.value as IssueType)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/30 text-xs text-on-surface"
                  >
                    {MANUAL_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {issueTypeLabel(t)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex justify-between text-xs text-on-surface-variant mb-1">
                    <span>Manual Severity</span>
                    <span className="font-mono text-secondary font-bold">
                      {manualSeverity} / 5
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={1}
                    value={manualSeverity}
                    onChange={(e) => setManualSeverity(Number(e.target.value))}
                    className="w-full accent-[#a078ff]"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleProceed}
              className="w-full py-2.5 px-4 rounded-xl bg-tertiary text-on-tertiary font-semibold text-sm hover:brightness-110 transition-all flex items-center justify-center gap-2"
            >
              <span>Continue to Complaint Generator</span>
              <span className="material-symbols-outlined text-base">
                arrow_forward
              </span>
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  );
};
