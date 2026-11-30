import React, { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { ApiTicket } from "../types/civic";

interface LeafletMapProps {
  tickets?: ApiTicket[];
  selectedTicketId?: string | null;
  onSelectTicket?: (id: string) => void;
  showClusters?: boolean;
  showHeatLayer?: boolean;
  draggablePin?: { lat: number; lng: number };
  onPinMove?: (lat: number, lng: number) => void;
  userLocation?: { lat: number; lng: number } | null;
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
  userLocation = null,
  heightClass = "h-[460px]",
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const pinMarkerRef = useRef<L.Marker | null>(null);
  const userMarkerRef = useRef<L.CircleMarker | null>(null);
  const onPinMoveRef = useRef(onPinMove);
  onPinMoveRef.current = onPinMove;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = draggablePin
      ? [draggablePin.lat, draggablePin.lng]
      : userLocation
      ? [userLocation.lat, userLocation.lng]
      : [40.7138, -74.0055];

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: draggablePin ? 16 : 15,
      zoomControl: true,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; Map contributors",
      maxZoom: 19,
      className: "civic-dark-tiles",
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      pinMarkerRef.current = null;
      userMarkerRef.current = null;
    };
  }, []);

  // Sync ticket markers, 50m cluster circles, and heat density layer
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    for (const t of tickets) {
      const color = statusColor(t);
      const isSelected = selectedTicketId === t.id;

      if (showHeatLayer) {
        L.circle([t.lat, t.lng], {
          radius: 75 + t.priorityScore,
          stroke: false,
          fillColor: t.severity >= 4 || t.isOverdue ? "#ffb0cd" : "#a078ff",
          fillOpacity: 0.16,
        }).addTo(group);
      }

      if (showClusters) {
        L.circle([t.lat, t.lng], {
          radius: 50,
          color,
          weight: isSelected ? 2 : 1,
          dashArray: "4 4",
          fillColor: color,
          fillOpacity: isSelected ? 0.18 : 0.07,
        }).addTo(group);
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

      const marker = L.marker([t.lat, t.lng], { icon }).addTo(group);
      marker.bindTooltip(`${t.code} • ${t.title} (P${t.priorityScore})`, {
        direction: "top",
        offset: [0, -8],
      });
      marker.on("click", () => {
        onSelectTicket?.(t.id);
      });
    }
  }, [tickets, selectedTicketId, showClusters, showHeatLayer, onSelectTicket]);

  // Sync user GPS marker when triggered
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
        .bindTooltip("Your Current Location", { direction: "top" })
        .addTo(map);
    } else {
      userMarkerRef.current.setLatLng([userLocation.lat, userLocation.lng]);
    }
    map.setView([userLocation.lat, userLocation.lng], 16, { animate: true });
  }, [userLocation]);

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

      marker.on("dragend", () => {
        const pos = marker.getLatLng();
        onPinMoveRef.current?.(
          Number(pos.lat.toFixed(6)),
          Number(pos.lng.toFixed(6))
        );
      });

      map.on("click", (e: L.LeafletMouseEvent) => {
        marker.setLatLng(e.latlng);
        onPinMoveRef.current?.(
          Number(e.latlng.lat.toFixed(6)),
          Number(e.latlng.lng.toFixed(6))
        );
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
      `}</style>
      <div ref={containerRef} className="w-full h-full z-10" />
    </div>
  );
};
