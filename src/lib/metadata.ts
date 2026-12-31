import exifr from "exifr";

export type PanoramaMetadata = {
  latitude: number | null;
  longitude: number | null;
  headingDegrees: number;
  cameraPitchDegrees: number | null;
  altitudeMeters: number | null;
};

type ExifResult = Record<string, unknown> & {
  latitude?: number;
  longitude?: number;
  GPSLatitude?: number;
  GPSLongitude?: number;
  GPSAltitude?: number;
  GpsLatitude?: number | string;
  GpsLongitude?: number | string;
  AbsoluteAltitude?: number | string;
  PoseHeadingDegrees?: number | string;
  PosePitchDegrees?: number | string;
  GimbalYawDegree?: number | string;
  GimbalPitchDegree?: number | string;
  FlightYawDegree?: number | string;
};

function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/^\+/, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function cameraPitchDegrees(exif: ExifResult | undefined): number | null {
  return (
    numericValue(exif?.PosePitchDegrees) ??
    numericValue(exif?.GimbalPitchDegree)
  );
}

export async function readPanoramaMetadata(file: Blob): Promise<PanoramaMetadata> {
  const exif = (await exifr.parse(file, {
    gps: true,
    xmp: true,
    exif: true,
  })) as ExifResult | undefined;

  const latitude =
    numericValue(exif?.latitude) ??
    numericValue(exif?.GPSLatitude) ??
    numericValue(exif?.GpsLatitude);
  const longitude =
    numericValue(exif?.longitude) ??
    numericValue(exif?.GPSLongitude) ??
    numericValue(exif?.GpsLongitude);
  const altitude =
    numericValue(exif?.AbsoluteAltitude) ?? numericValue(exif?.GPSAltitude);
  const heading =
    numericValue(exif?.PoseHeadingDegrees) ??
    numericValue(exif?.GimbalYawDegree) ??
    numericValue(exif?.FlightYawDegree) ??
    0;

  return {
    latitude,
    longitude,
    headingDegrees: ((heading % 360) + 360) % 360,
    altitudeMeters: altitude,
    cameraPitchDegrees: cameraPitchDegrees(exif),
  };
}
