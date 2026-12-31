import { describe, expect, it } from "vitest";
import {
  angleDifference,
  findDefaultPanorama,
  findNextPanorama,
} from "./navigation";
import type { Panorama } from "./supabase";

function panorama(
  id: string,
  latitude: number,
  longitude: number,
  heading = 0,
): Panorama {
  return {
    id,
    area_id: "area",
    title: id,
    image_path: `${id}.jpg`,
    latitude,
    longitude,
    heading_degrees: heading,
    camera_pitch_degrees: null,
    altitude_m: null,
    created_at: "",
  };
}

describe("findNextPanorama", () => {
  const origin = panorama("origin", 0, 0);

  it("preserves the shortest heading offset across north", () => {
    expect(angleDifference(5, 350)).toBe(15);
    expect(angleDifference(350, 5)).toBe(-15);
  });

  it("chooses the nearby candidate in the requested view direction", () => {
    const east = panorama("east", 0, 0.001);
    const north = panorama("north", 0.01, 0);

    expect(findNextPanorama(origin, [origin, east, north], 90, "forward")?.id).toBe("east");
    expect(findNextPanorama(origin, [origin, east, north], 90, "left")?.id).toBe("north");
  });

  it("does not choose a panorama behind the requested direction", () => {
    const south = panorama("south", -0.001, 0);

    expect(findNextPanorama(origin, [origin, south], 0, "forward")).toBeNull();
    expect(findNextPanorama(origin, [origin, south], 0, "back")?.id).toBe("south");
  });

  it("ignores candidates without coordinates", () => {
    const noLocation = panorama("no-location", 0, 0.001);
    noLocation.latitude = null;
    const east = panorama("east", 0, 0.002);

    expect(findNextPanorama(origin, [noLocation, east], 90, "forward")?.id).toBe("east");
    expect(findNextPanorama(noLocation, [origin, east], 90, "forward")).toBeNull();
  });
});

describe("findDefaultPanorama", () => {
  it("returns the configured default only when it belongs to the area", () => {
    const selectedArea = { id: "area", default_panorama_id: "default" };
    const defaultPanorama = panorama("default", 0, 0);
    const otherAreaPanorama = {
      ...panorama("other-default", 0, 0),
      area_id: "other-area",
    };

    expect(
      findDefaultPanorama(selectedArea, [
        defaultPanorama,
        otherAreaPanorama,
      ]),
    ).toBe(defaultPanorama);
    expect(
      findDefaultPanorama(
        { ...selectedArea, default_panorama_id: "other-default" },
        [otherAreaPanorama],
      ),
    ).toBeNull();
  });
});
