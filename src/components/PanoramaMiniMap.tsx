import { useEffect, useMemo, useRef } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Panorama } from "../lib/supabase";

type Props = {
  panoramas: Panorama[];
  currentPanoramaId: string;
};

type LocatedPanorama = {
  panorama: Panorama;
  position: [number, number];
};

export default function PanoramaMiniMap({
  panoramas,
  currentPanoramaId,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const points = useMemo(
    () =>
      panoramas.flatMap((panorama): LocatedPanorama[] =>
        panorama.latitude === null || panorama.longitude === null
          ? []
          : [
              {
                panorama,
                position: [panorama.latitude, panorama.longitude],
              },
            ],
      ),
    [panoramas],
  );
  const currentPoint =
    points.find(({ panorama }) => panorama.id === currentPanoramaId) ?? null;
  const initialPoint = currentPoint ?? points[0];

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = L.map(container, {
      zoomControl: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
    });
    const markers = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersRef.current = markers;

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const markers = markersRef.current;
    if (!map || !markers) return;
    markers.clearLayers();
    if (points.length === 0) return;

    for (const { panorama, position } of points) {
      const isCurrent = panorama.id === currentPanoramaId;
      L.circleMarker(position, {
        radius: isCurrent ? 8 : 5,
        color: isCurrent ? "#ffffff" : "#1d3328",
        fillColor: isCurrent ? "#f28a45" : "#a8d18d",
        fillOpacity: 1,
        weight: isCurrent ? 3 : 2,
      })
        .bindTooltip(panorama.title)
        .addTo(markers);
    }

    if (points.length === 1) {
      map.setView(points[0].position, 16, { animate: false });
    } else {
      map.fitBounds(
        L.latLngBounds(points.map(({ position }) => position)),
        { padding: [18, 18], maxZoom: 16, animate: false },
      );
    }

    if (!tileLayerRef.current) {
      tileLayerRef.current = L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          maxZoom: 19,
        },
      ).addTo(map);
    }
  }, [currentPanoramaId, points]);

  return (
    <div className="viewer-minimap" aria-label="Panorama locations and roads">
      <div className="viewer-minimap-map" ref={containerRef} />
      <span className="viewer-minimap-label">
        {currentPoint?.panorama.title ?? "Current location unavailable"}
      </span>
      {!initialPoint && (
        <span className="viewer-minimap-no-data">
          Panorama locations unavailable
        </span>
      )}
    </div>
  );
}
