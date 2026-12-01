export interface IndianCityPreset {
  id: string;
  name: string;
  state: string;
  wardLabel: string;
  lat: number;
  lng: number;
}

export interface ReverseGeoResult {
  address: string;
  wardLabel: string;
  city: string;
  state: string;
  postcode: string;
  countryCode: string;
}

export interface SearchGeoResult {
  label: string;
  shortLabel: string;
  wardLabel: string;
  lat: number;
  lng: number;
  city: string;
  state: string;
  postcode: string;
}

export interface DetectedLocation {
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  address: string;
  wardLabel: string;
  city: string;
  state: string;
  postcode: string;
  countryCode: string;
  source: "gps" | "network" | "fallback";
  gpsBlockedInFrame?: boolean;
  statusMessage: string;
}

export const INDIAN_HUB_CITIES: IndianCityPreset[] = [
  {
    id: "delhi",
    name: "New Delhi",
    state: "Delhi",
    wardLabel: "Connaught Place, New Delhi",
    lat: 28.6315,
    lng: 77.2167,
  },
  {
    id: "mumbai",
    name: "Mumbai",
    state: "Maharashtra",
    wardLabel: "Bandra West, Mumbai",
    lat: 19.0596,
    lng: 72.8295,
  },
  {
    id: "bengaluru",
    name: "Bengaluru",
    state: "Karnataka",
    wardLabel: "Indiranagar, Bengaluru",
    lat: 12.9784,
    lng: 77.6408,
  },
  {
    id: "chandigarh",
    name: "Chandigarh",
    state: "Chandigarh",
    wardLabel: "Sector 17, Chandigarh",
    lat: 30.7398,
    lng: 76.7827,
  },
  {
    id: "hyderabad",
    name: "Hyderabad",
    state: "Telangana",
    wardLabel: "Banjara Hills, Hyderabad",
    lat: 17.4156,
    lng: 78.4347,
  },
  {
    id: "pune",
    name: "Pune",
    state: "Maharashtra",
    wardLabel: "Shivajinagar, Pune",
    lat: 18.5314,
    lng: 73.8446,
  },
  {
    id: "chennai",
    name: "Chennai",
    state: "Tamil Nadu",
    wardLabel: "T. Nagar, Chennai",
    lat: 13.0418,
    lng: 80.2341,
  },
  {
    id: "kolkata",
    name: "Kolkata",
    state: "West Bengal",
    wardLabel: "Park Street, Kolkata",
    lat: 22.5519,
    lng: 88.3532,
  },
];

export async function reverseGeocodeIndia(
  lat: number,
  lng: number
): Promise<ReverseGeoResult> {
  try {
    const res = await fetch(
      `/api/geo/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
    );
    if (res.ok) {
      return (await res.json()) as ReverseGeoResult;
    }
  } catch {
    // ignore network failure
  }
  return {
    address: `Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
    wardLabel: "India Civic Network",
    city: "New Delhi",
    state: "Delhi",
    postcode: "",
    countryCode: "IN",
  };
}

export async function searchIndiaLocations(
  query: string
): Promise<SearchGeoResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  try {
    const res = await fetch(`/api/geo/search?q=${encodeURIComponent(q)}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: SearchGeoResult[] };
    return data.results || [];
  } catch {
    return [];
  }
}

function getPositionPromise(
  options: PositionOptions
): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

async function fetchWithTimeoutJson(
  url: string,
  ms = 4000
): Promise<Record<string, unknown> | null> {
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), ms);
    const resp = await fetch(url, { signal: ctrl.signal });
    window.clearTimeout(timer);
    if (!resp.ok) return null;
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function detectNetworkFallbackLocation(
  gpsBlockedInFrame = false
): Promise<DetectedLocation> {
  let lat = 28.6315;
  let lng = 77.2167;
  let city = "New Delhi";
  let region = "Delhi";
  let countryCode = "IN";
  let postcode = "110001";
  let source: "network" | "fallback" = "fallback";

  // 1. Browser-direct geojs.io (uses visitor's actual IP, CORS enabled)
  const g1 = await fetchWithTimeoutJson("https://get.geojs.io/v1/ip/geo.json");
  if (
    g1 &&
    Number.isFinite(Number(g1.latitude)) &&
    Number.isFinite(Number(g1.longitude))
  ) {
    lat = Number(Number(g1.latitude).toFixed(6));
    lng = Number(Number(g1.longitude).toFixed(6));
    city = String(g1.city || city);
    region = String(g1.region || region);
    countryCode = String(g1.country_code || "IN").toUpperCase();
    source = "network";
  } else {
    // 2. Browser-direct ipwho.is
    const g2 = await fetchWithTimeoutJson("https://ipwho.is/");
    if (
      g2 &&
      g2.success === true &&
      Number.isFinite(Number(g2.latitude)) &&
      Number.isFinite(Number(g2.longitude))
    ) {
      lat = Number(Number(g2.latitude).toFixed(6));
      lng = Number(Number(g2.longitude).toFixed(6));
      city = String(g2.city || city);
      region = String(g2.region || region);
      countryCode = String(g2.country_code || "IN").toUpperCase();
      postcode = String(g2.postal || "");
      source = "network";
    } else {
      // 3. Browser-direct ipinfo.io
      const g3 = await fetchWithTimeoutJson("https://ipinfo.io/json");
      const locParts = typeof g3?.loc === "string" ? g3.loc.split(",") : [];
      if (
        g3 &&
        locParts.length === 2 &&
        Number.isFinite(Number(locParts[0])) &&
        Number.isFinite(Number(locParts[1]))
      ) {
        lat = Number(Number(locParts[0]).toFixed(6));
        lng = Number(Number(locParts[1]).toFixed(6));
        city = String(g3.city || city);
        region = String(g3.region || region);
        countryCode = String(g3.country || "IN").toUpperCase();
        postcode = String(g3.postal || "");
        source = "network";
      } else {
        // 4. Server proxy IP cascade (/api/geo/detect)
        const srv = await fetchWithTimeoutJson("/api/geo/detect", 5000);
        if (srv && Number.isFinite(Number(srv.lat)) && Number.isFinite(Number(srv.lng))) {
          lat = Number(srv.lat);
          lng = Number(srv.lng);
          city = String(srv.city || city);
          region = String(srv.region || region);
          countryCode = String(srv.countryCode || "IN").toUpperCase();
          postcode = String(srv.postcode || "");
          source = srv.source === "network" ? "network" : "fallback";
        }
      }
    }
  }

  const rev = await reverseGeocodeIndia(lat, lng);
  const resolvedCity = rev.city || city;
  const resolvedState = rev.state || region;
  const resolvedCountry = rev.countryCode || countryCode;
  const wardLabel =
    rev.wardLabel || `${resolvedCity}${resolvedState ? `, ${resolvedState}` : ""}`;

  const frameNote = gpsBlockedInFrame
    ? "Preview frame blocked hardware GPS — "
    : "";

  return {
    lat,
    lng,
    accuracyMeters: null,
    address: rev.address,
    wardLabel,
    city: resolvedCity,
    state: resolvedState,
    postcode: rev.postcode || postcode,
    countryCode: resolvedCountry,
    source,
    gpsBlockedInFrame,
    statusMessage:
      source === "network"
        ? `${frameNote}Detected via network (${resolvedCity}${resolvedState ? `, ${resolvedState}` : ""}). Open in a full tab for street-level GPS or search/drag pin.`
        : `${frameNote}Centered on Central Delhi default — allow location in a full browser tab or search your Indian PIN/city.`,
  };
}

export async function detectCurrentLocation(): Promise<DetectedLocation> {
  let gpsBlockedInFrame = false;

  if (typeof navigator !== "undefined" && navigator.geolocation) {
    try {
      const pos = await getPositionPromise({
        enableHighAccuracy: true,
        timeout: 5500,
        maximumAge: 15000,
      });
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      const accuracyMeters = Math.round(pos.coords.accuracy);
      const rev = await reverseGeocodeIndia(lat, lng);
      return {
        lat,
        lng,
        accuracyMeters,
        address: rev.address,
        wardLabel: rev.wardLabel,
        city: rev.city,
        state: rev.state,
        postcode: rev.postcode,
        countryCode: rev.countryCode,
        source: "gps",
        gpsBlockedInFrame: false,
        statusMessage: `Live GPS locked (±${accuracyMeters}m) • ${rev.wardLabel}`,
      };
    } catch (err) {
      const geoErr = err as GeolocationPositionError;
      if (geoErr?.code === 1) {
        gpsBlockedInFrame = true;
      } else {
        try {
          const pos = await getPositionPromise({
            enableHighAccuracy: false,
            timeout: 5000,
            maximumAge: 60000,
          });
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          const accuracyMeters = Math.round(pos.coords.accuracy);
          const rev = await reverseGeocodeIndia(lat, lng);
          return {
            lat,
            lng,
            accuracyMeters,
            address: rev.address,
            wardLabel: rev.wardLabel,
            city: rev.city,
            state: rev.state,
            postcode: rev.postcode,
            countryCode: rev.countryCode,
            source: "gps",
            gpsBlockedInFrame: false,
            statusMessage: `Location locked (±${accuracyMeters}m) • ${rev.wardLabel}`,
          };
        } catch (err2) {
          if ((err2 as GeolocationPositionError)?.code === 1) {
            gpsBlockedInFrame = true;
          }
        }
      }
    }
  }

  return detectNetworkFallbackLocation(gpsBlockedInFrame);
}
