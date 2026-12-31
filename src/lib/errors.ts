export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error !== "object" || error === null) return String(error);

  const message =
    "message" in error && typeof error.message === "string" ? error.message : "";
  const details =
    "details" in error && typeof error.details === "string" ? error.details : "";
  const hint = "hint" in error && typeof error.hint === "string" ? error.hint : "";
  const context = [details, hint].filter(Boolean).join("; ");

  return (
    [message, context ? `(${context})` : ""].filter(Boolean).join(" ") ||
    String(error)
  );
}
