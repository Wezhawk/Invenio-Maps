import type { Area, Panorama } from "./supabase";

const EARTH_RADIUS_METERS = 6_371_000;

export function normalizeHeading(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

export function angleDifference(a: number, b: number): number {
  return ((a - b + 540) % 360) - 180;
}

export function findDefaultPanorama(
  area: Pick<Area, "id" | "default_panorama_id">,
  panoramas: Panorama[],
): Panorama | null {
  return (
    panoramas.find(
      (panorama) =>
        panorama.id === area.default_panorama_id &&
        panorama.area_id === area.id,
    ) ?? null
  );
}

export function bearingBetween(
  from: Pick<Panorama, "latitude" | "longitude">,
  to: Pick<Panorama, "latitude" | "longitude">,
): number {
  if (
    from.latitude === null ||
    from.longitude === null ||
    to.latitude === null ||
    to.longitude === null
  ) {
    return Number.NaN;
  }
  const lat1 = (from.latitude * Math.PI) / 180;
  const lat2 = (to.latitude * Math.PI) / 180;
  const deltaLon = ((to.longitude - from.longitude) * Math.PI) / 180;
  const y = Math.sin(deltaLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);
  return normalizeHeading((Math.atan2(y, x) * 180) / Math.PI);
}

export function distanceBetween(
  from: Pick<Panorama, "latitude" | "longitude">,
  to: Pick<Panorama, "latitude" | "longitude">,
): number {
  if (
    from.latitude === null ||
    from.longitude === null ||
    to.latitude === null ||
    to.longitude === null
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const lat1 = (from.latitude * Math.PI) / 180;
  const lat2 = (to.latitude * Math.PI) / 180;
  const deltaLat = lat2 - lat1;
  const deltaLon = ((to.longitude - from.longitude) * Math.PI) / 180;
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNextPanorama(
  current: Panorama,
  panoramas: Panorama[],
  viewHeading: number,
  direction: "forward" | "back" | "left" | "right",
): Panorama | null {
  if (current.latitude === null || current.longitude === null) return null;

  const turn = { forward: 0, right: 90, back: 180, left: -90 }[direction];
  const desiredHeading = normalizeHeading(viewHeading + turn);
  const candidates = panoramas.flatMap((panorama) => {
    if (
      panorama.id === current.id ||
      panorama.latitude === null ||
      panorama.longitude === null
    ) {
      return [];
    }
    const distance = distanceBetween(current, panorama);
    const bearing = bearingBetween(current, panorama);
    const difference = Math.abs(angleDifference(bearing, desiredHeading));
    if (difference >= 90) return [];
    return [{ panorama, score: distance * (1 + difference / 90) ** 2 }];
  });

  candidates.sort((a, b) => a.score - b.score);
  return candidates[0]?.panorama ?? null;
}
