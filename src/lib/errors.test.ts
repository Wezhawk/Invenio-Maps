import { describe, expect, it } from "vitest";
import { errorMessage } from "./errors";

describe("errorMessage", () => {
  it("extracts database error details from plain objects", () => {
    expect(
      errorMessage({
        message: "Could not save pitch",
        details: "The column is missing",
        hint: "Apply the schema migration",
      }),
    ).toBe("Could not save pitch (The column is missing; Apply the schema migration)");
  });

  it("preserves standard Error messages", () => {
    expect(errorMessage(new Error("Request failed"))).toBe("Request failed");
  });
});
