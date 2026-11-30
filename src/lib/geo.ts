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

export async function detectNetworkFallbackLocation(): Promise<DetectedLocation> {
  let lat = 28.6315;
  let lng = 77.2167;
  let city = "New Delhi";
  let region = "Delhi";
  let countryCode = "IN";
  let postcode = "110001";
  let source: "network" | "fallback" = "fallback";

  // Try direct browser IP lookup first so we resolve the user's real browser IP
  // rather than the cloud hosting region's IP.
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 4500);
    const resp = await fetch("https://ipwho.is/", { signal: ctrl.signal });
    window.clearTimeout(timer);
    if (resp.ok) {
      const data = (await resp.json()) as {
        success?: boolean;
        latitude?: number;
        longitude?: number;
        city?: string;
        region?: string;
        country_code?: string;
        postal?: string;
      };
      if (
        data.success &&
        typeof data.latitude === "number" &&
        typeof data.longitude === "number"
      ) {
        lat = Number(data.latitude.toFixed(6));
        lng = Number(data.longitude.toFixed(6));
        city = data.city || city;
        region = data.region || region;
        countryCode = (data.country_code || "IN").toUpperCase();
        postcode = data.postal || "";
        source = "network";
      }
    }
  } catch {
    // Fall back to server proxy IP detection
    try {
      const srv = await fetch("/api/geo/detect");
      if (srv.ok) {
        const data = (await srv.json()) as {
          lat: number;
          lng: number;
          city: string;
          region: string;
          countryCode: string;
          postcode: string;
          source: "network" | "fallback";
        };
        lat = data.lat;
        lng = data.lng;
        city = data.city;
        region = data.region;
        countryCode = data.countryCode;
        postcode = data.postcode;
        source = data.source;
      }
    } catch {
      // keep default New Delhi center
    }
  }

  const rev = await reverseGeocodeIndia(lat, lng);
  const resolvedCity = rev.city || city;
  const resolvedState = rev.state || region;
  const wardLabel =
    rev.wardLabel || `${resolvedCity}${resolvedState ? `, ${resolvedState}` : ""}`;

  return {
    lat,
    lng,
    accuracyMeters: null,
    address: rev.address,
    wardLabel,
    city: resolvedCity,
    state: resolvedState,
    postcode: rev.postcode || postcode,
    countryCode: rev.countryCode || countryCode,
    source,
    statusMessage:
      source === "network"
        ? `Detected via network (${resolvedCity}${resolvedState ? `, ${resolvedState}` : ""}) — drag pin or search for street precision`
        : `Centered on Ward 7 - Central Delhi (enable browser GPS or search any Indian PIN/address)`,
  };
}

export async function detectCurrentLocation(): Promise<DetectedLocation> {
  // 1. Try high-accuracy device GPS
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
        statusMessage: `Live GPS locked (±${accuracyMeters}m) • ${rev.wardLabel}`,
      };
    } catch (err) {
      const geoErr = err as GeolocationPositionError;
      // 2. If not explicitly denied by permissions policy, try Wi-Fi / network GPS
      if (geoErr?.code !== 1) {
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
            statusMessage: `Location locked (±${accuracyMeters}m) • ${rev.wardLabel}`,
          };
        } catch {
          // proceed to IP network fallback
        }
      }
    }
  }

  // 3. Automatic IP / network geolocation fallback (works inside embedded preview frames)
  return detectNetworkFallbackLocation();
}
