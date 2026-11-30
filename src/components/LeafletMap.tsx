import React, { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MarkerClusterGroup } from "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { LocateControl } from "leaflet.locatecontrol";
import "leaflet.locatecontrol/dist/L.Control.Locate.min.css";
import { Geocoder, geocoders } from "leaflet-control-geocoder";
import "leaflet-control-geocoder/dist/Control.Geocoder.css";
import {
  detectNetworkFallbackLocation,
  DetectedLocation,
  reverseGeocodeIndia,
} from "../lib/geo";
import { ApiTicket } from "../types/civic";

interface LeafletMapProps {
  tickets?: ApiTicket[];
  selectedTicketId?: string | null;
  onSelectTicket?: (id: string) => void;
  showClusters?: boolean;
  showHeatLayer?: boolean;
  draggablePin?: { lat: number; lng: number };
  onPinMove?: (lat: number, lng: number) => void;
  onAddressResolved?: (address: string, wardLabel: string, lat: number, lng: number) => void;
  onDetectedLocation?: (loc: DetectedLocation) => void;
  userLocation?: { lat: number; lng: number; accuracyMeters?: number | null } | null;
  centerOn?: { lat: number; lng: number; zoom?: number; seq: number } | null;
  heightClass?: string;
}

function statusColor(t: ApiTicket): string {
  if (t.escalationLevel >= 2 || t.isOverdue) return "#ffb4ab";
  if (t.status === "citizen_verified") return "#4edea3";
  if (t.status === "fixed") return "#d0bcff";
  if (t.reportsCount > 1) return "#ffb0cd";
  return "#a078ff";
}

export const LeafletMap: React.FC<LeafletMapProps> = ({
  tickets = [],
  selectedTicketId,
  onSelectTicket,
  showClusters = true,
  showHeatLayer = false,
  draggablePin,
  onPinMove,
  onAddressResolved,
  onDetectedLocation,
  userLocation = null,
  centerOn = null,
  heightClass = "h-[460px]",
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const ringsLayerRef = useRef<L.LayerGroup | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const pinMarkerRef = useRef<L.Marker | null>(null);
  const userMarkerRef = useRef<L.CircleMarker | null>(null);
  const userAccuracyRef = useRef<L.Circle | null>(null);

  const onPinMoveRef = useRef(onPinMove);
  onPinMoveRef.current = onPinMove;
  const onAddressResolvedRef = useRef(onAddressResolved);
  onAddressResolvedRef.current = onAddressResolved;
  const onDetectedLocationRef = useRef(onDetectedLocation);
  onDetectedLocationRef.current = onDetectedLocation;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = draggablePin
      ? [draggablePin.lat, draggablePin.lng]
      : userLocation
      ? [userLocation.lat, userLocation.lng]
      : [28.6315, 77.2167];

    const indiaBounds = L.latLngBounds(
      L.latLng(6.4, 68.0),
      L.latLng(37.2, 97.5)
    );

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: draggablePin ? 16 : 14,
      minZoom: 4,
      maxZoom: 19,
      maxBounds: indiaBounds.pad(0.25),
      zoomControl: true,
      attributionControl: false,
    });

    // Base Map Layer 1: Civic Dark India Map
    const darkIndiaLayer = L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
        className: "civic-dark-tiles",
      }
    );

    // Base Map Layer 2: Crisp India Street Map (full colour roads & Hindi/English labels)
    const streetIndiaLayer = L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
      }
    );

    // Base Map Layer 3: High-Res Satellite Aerial View across India
    const satelliteIndiaLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
      }
    );

    darkIndiaLayer.addTo(map);

    L.control
      .layers(
        {
          "Civic Dark India Map": darkIndiaLayer,
          "India Street Map": streetIndiaLayer,
          "Satellite Aerial View": satelliteIndiaLayer,
        },
        {},
        { position: "bottomright", collapsed: true }
      )
      .addTo(map);

    // Plugin 1: India Address / PIN Code Search Geocoder
    const indiaGeocoder = new Geocoder({
      position: "topright",
      defaultMarkGeocode: false,
      collapsed: true,
      expand: "click",
      placeholder: "Search Indian road, area, or PIN...",
      errorMessage: "No matching Indian location found.",
      geocoder: geocoders.nominatim({
        geocodingQueryParams: {
          countrycodes: "in",
          "accept-language": "en-IN,en",
          addressdetails: 1,
        },
      }),
    });

    indiaGeocoder.on("markgeocode", async (ev) => {
      const center = ev.geocode.center;
      const lat = Number(center.lat.toFixed(6));
      const lng = Number(center.lng.toFixed(6));
      map.flyTo([lat, lng], 16, { duration: 0.7 });
      if (pinMarkerRef.current) {
        pinMarkerRef.current.setLatLng([lat, lng]);
      }
      onPinMoveRef.current?.(lat, lng);
      const rev = await reverseGeocodeIndia(lat, lng);
      onAddressResolvedRef.current?.(
        rev.address || ev.geocode.name,
        rev.wardLabel,
        lat,
        lng
      );
    });
    indiaGeocoder.addTo(map);

    // Plugin 2: Live GPS Locate Control with automatic Network IP Fallback for iframes
    const locateCtrl = new LocateControl({
      position: "topleft",
      flyTo: true,
      setView: "once",
      initialZoomLevel: 15,
      showPopup: false,
      drawCircle: true,
      drawMarker: false,
      strings: {
        title: "Detect my current location",
      },
      locateOptions: {
        enableHighAccuracy: true,
        timeout: 6000,
        maximumAge: 15000,
      },
      onLocationError: () => {
        locateCtrl.stop();
        detectNetworkFallbackLocation().then((loc) => {
          map.flyTo([loc.lat, loc.lng], 14, { duration: 0.8 });
          if (pinMarkerRef.current) {
            pinMarkerRef.current.setLatLng([loc.lat, loc.lng]);
            onPinMoveRef.current?.(loc.lat, loc.lng);
          }
          onDetectedLocationRef.current?.(loc);
        });
      },
    });
    locateCtrl.addTo(map);

    map.on("locationfound", async (e: L.LocationEvent) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      const acc = Math.round(e.accuracy || 0);
      if (pinMarkerRef.current) {
        pinMarkerRef.current.setLatLng([lat, lng]);
        onPinMoveRef.current?.(lat, lng);
      }
      const rev = await reverseGeocodeIndia(lat, lng);
      onDetectedLocationRef.current?.({
        lat,
        lng,
        accuracyMeters: acc,
        address: rev.address,
        wardLabel: rev.wardLabel,
        city: rev.city,
        state: rev.state,
        postcode: rev.postcode,
        countryCode: rev.countryCode,
        source: "gps",
        statusMessage: `Live GPS locked (±${acc}m) • ${rev.wardLabel}`,
      });
    });

    ringsLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      ringsLayerRef.current = null;
      markerLayerRef.current = null;
      pinMarkerRef.current = null;
      userMarkerRef.current = null;
      userAccuracyRef.current = null;
    };
  }, []);

  // Plugin 3: MarkerClusterGroup + 50m radius rings + heat density layer
  useEffect(() => {
    const map = mapRef.current;
    const ringsGroup = ringsLayerRef.current;
    if (!map || !ringsGroup) return;

    ringsGroup.clearLayers();
    if (markerLayerRef.current) {
      map.removeLayer(markerLayerRef.current);
      markerLayerRef.current = null;
    }

    const markerContainer: L.LayerGroup = showClusters
      ? (new MarkerClusterGroup({
          maxClusterRadius: 46,
          showCoverageOnHover: false,
          spiderfyOnMaxZoom: true,
          disableClusteringAtZoom: 17,
          iconCreateFunction: (cluster) => {
            const count = cluster.getChildCount();
            return L.divIcon({
              className: "civic-cluster-wrapper",
              html: `<div style="
                width:34px;height:34px;border-radius:9999px;
                background:rgba(160,120,255,0.28);
                border:2px solid #d0bcff;
                color:#ffffff;font-weight:700;font-size:12px;
                display:flex;align-items:center;justify-content:center;
                box-shadow:0 0 18px rgba(160,120,255,0.55);
                backdrop-filter:blur(6px);
              ">${count}</div>`,
              iconSize: [34, 34],
              iconAnchor: [17, 17],
            });
          },
        }) as unknown as L.LayerGroup)
      : L.layerGroup();

    for (const t of tickets) {
      const color = statusColor(t);
      const isSelected = selectedTicketId === t.id;

      if (showHeatLayer) {
        L.circle([t.lat, t.lng], {
          radius: 75 + t.priorityScore,
          stroke: false,
          fillColor: t.severity >= 4 || t.isOverdue ? "#ffb0cd" : "#a078ff",
          fillOpacity: 0.16,
        }).addTo(ringsGroup);
      }

      if (showClusters) {
        L.circle([t.lat, t.lng], {
          radius: 50,
          color,
          weight: isSelected ? 2 : 1,
          dashArray: "4 4",
          fillColor: color,
          fillOpacity: isSelected ? 0.18 : 0.07,
        }).addTo(ringsGroup);
      }

      const icon = L.divIcon({
        className: "civic-marker-wrapper",
        html: `<div style="
          width:${isSelected ? 18 : 13}px;
          height:${isSelected ? 18 : 13}px;
          border-radius:9999px;
          background:${color};
          border:2.5px solid #0a0e18;
          box-shadow:0 0 ${isSelected ? 16 : 8}px ${color};
        "></div>`,
        iconSize: [isSelected ? 18 : 13, isSelected ? 18 : 13],
        iconAnchor: [isSelected ? 9 : 6.5, isSelected ? 9 : 6.5],
      });

      const marker = L.marker([t.lat, t.lng], { icon });
      marker.bindTooltip(`${t.code} • ${t.title} (P${t.priorityScore})`, {
        direction: "top",
        offset: [0, -8],
      });
      marker.on("click", () => {
        onSelectTicket?.(t.id);
      });
      markerContainer.addLayer(marker);
    }

    markerContainer.addTo(map);
    markerLayerRef.current = markerContainer;
  }, [tickets, selectedTicketId, showClusters, showHeatLayer, onSelectTicket]);

  // Sync user GPS / network location marker & accuracy ring
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userLocation) return;

    if (!userMarkerRef.current) {
      userMarkerRef.current = L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 8,
        color: "#ffffff",
        weight: 2.5,
        fillColor: "#4edea3",
        fillOpacity: 1,
      })
        .bindTooltip("Your Detected Location", { direction: "top" })
        .addTo(map);
    } else {
      userMarkerRef.current.setLatLng([userLocation.lat, userLocation.lng]);
    }

    if (userLocation.accuracyMeters && userLocation.accuracyMeters > 0) {
      const clampedRadius = Math.min(userLocation.accuracyMeters, 600);
      if (!userAccuracyRef.current) {
        userAccuracyRef.current = L.circle([userLocation.lat, userLocation.lng], {
          radius: clampedRadius,
          color: "#4edea3",
          weight: 1,
          fillColor: "#4edea3",
          fillOpacity: 0.12,
        }).addTo(map);
      } else {
        userAccuracyRef.current.setLatLng([userLocation.lat, userLocation.lng]);
        userAccuracyRef.current.setRadius(clampedRadius);
      }
    }

    map.flyTo([userLocation.lat, userLocation.lng], 15, { duration: 0.7 });
  }, [userLocation]);

  // Fly map when external Indian city or search result is chosen
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !centerOn) return;
    map.flyTo([centerOn.lat, centerOn.lng], centerOn.zoom || 15, {
      duration: 0.7,
    });
  }, [centerOn]);

  // Sync draggable pin for AI Reporting Studio
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !draggablePin) return;

    if (!pinMarkerRef.current) {
      const pinIcon = L.divIcon({
        className: "civic-pin-wrapper",
        html: `<div style="
          width:22px;height:22px;border-radius:9999px;
          background:#a078ff;border:3px solid #ffffff;
          box-shadow:0 0 18px rgba(160,120,255,0.85);
        "></div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });

      const marker = L.marker([draggablePin.lat, draggablePin.lng], {
        draggable: true,
        icon: pinIcon,
      }).addTo(map);

      marker.on("dragend", async () => {
        const pos = marker.getLatLng();
        const lat = Number(pos.lat.toFixed(6));
        const lng = Number(pos.lng.toFixed(6));
        onPinMoveRef.current?.(lat, lng);
        const rev = await reverseGeocodeIndia(lat, lng);
        onAddressResolvedRef.current?.(rev.address, rev.wardLabel, lat, lng);
      });

      map.on("click", async (e: L.LeafletMouseEvent) => {
        const lat = Number(e.latlng.lat.toFixed(6));
        const lng = Number(e.latlng.lng.toFixed(6));
        marker.setLatLng([lat, lng]);
        onPinMoveRef.current?.(lat, lng);
        const rev = await reverseGeocodeIndia(lat, lng);
        onAddressResolvedRef.current?.(rev.address, rev.wardLabel, lat, lng);
      });

      pinMarkerRef.current = marker;
    } else {
      pinMarkerRef.current.setLatLng([draggablePin.lat, draggablePin.lng]);
      map.panTo([draggablePin.lat, draggablePin.lng]);
    }
  }, [draggablePin]);

  return (
    <div
      className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-outline-variant/25 bg-[#0a0e18]`}
    >
      <style>{`
        .civic-dark-tiles {
          filter: invert(92%) hue-rotate(190deg) brightness(88%) contrast(94%);
        }
        .leaflet-container {
          background: #0a0e18;
          font-family: var(--font-sans);
        }
        .leaflet-control-geocoder,
        .leaflet-control-layers,
        .leaflet-bar a {
          background-color: #151925 !important;
          color: #e4e1ee !important;
          border-color: rgba(160, 120, 255, 0.35) !important;
        }
        .leaflet-control-geocoder-form input {
          background: #0b0e18 !important;
          color: #f3effc !important;
          font-size: 12px !important;
          padding: 4px 8px !important;
        }
        .leaflet-control-geocoder-alternatives {
          background: #151925 !important;
          color: #e4e1ee !important;
        }
        .leaflet-control-geocoder-alternatives li a:hover {
          background: rgba(160, 120, 255, 0.25) !important;
        }
        .leaflet-control-layers-expanded {
          padding: 8px 10px !important;
          font-size: 12px !important;
        }
      `}</style>
      <div ref={containerRef} className="w-full h-full z-10" />
    </div>
  );
};
