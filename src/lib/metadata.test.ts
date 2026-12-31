import { describe, expect, it } from "vitest";
import { cameraPitchDegrees } from "./metadata";

describe("cameraPitchDegrees", () => {
  it("uses the Photo Sphere pose before DJI gimbal pitch", () => {
    expect(
      cameraPitchDegrees({ PosePitchDegrees: -12, GimbalPitchDegree: -22.7 }),
    ).toBe(-12);
  });

  it("falls back to DJI gimbal pitch when there is no Photo Sphere pose", () => {
    expect(cameraPitchDegrees({ GimbalPitchDegree: "-22.7" })).toBe(-22.7);
    expect(cameraPitchDegrees(undefined)).toBeNull();
  });
});
