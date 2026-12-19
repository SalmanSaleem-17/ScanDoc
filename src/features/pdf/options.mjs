// Choices for the PDFs this app writes, kept free of native modules so the
// rules people meet (which passwords are accepted, what a copy is called) are
// pinned by tests. The native writer enforces the same limits again.

/** Paper sizes the writer knows. "fit" makes each page the shape of its image. */
export const PAGE_SIZES = Object.freeze([
  { id: "a4", title: "A4", detail: "210 × 297 mm" },
  { id: "letter", title: "Letter", detail: "8.5 × 11 in" },
  { id: "legal", title: "Legal", detail: "8.5 × 14 in" },
  { id: "a5", title: "A5", detail: "148 × 210 mm" },
  { id: "fit", title: "Fit to image", detail: "No paper around the page" },
]);

/** White space around the page image, in PDF points (72 per inch). */
export const MARGINS = Object.freeze([
  { id: "none", title: "None", points: 0 },
  { id: "narrow", title: "Narrow", points: 18 },
  { id: "normal", title: "Normal", points: 36 },
  { id: "wide", title: "Wide", points: 54 },
]);

export function marginPoints(id) {
  return MARGINS.find((margin) => margin.id === id)?.points ?? 0;
}

export const PASSWORD_MIN = 4;
export const PASSWORD_MAX = 32;

/**
 * Why a password cannot be used, or "" when it can. Only the characters on an
 * English keyboard are accepted: PDF readers disagree on how to encode
 * anything else, and a file its owner cannot open is worse than a stricter
 * rule. `again` is the confirmation field.
 */
export function passwordProblem(password, again) {
  const value = String(password ?? "");
  if (!value) return "Enter a password.";
  if (value.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (value.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (!/^[\x20-\x7E]+$/.test(value))
    return "Use English letters, numbers and common symbols only, so every PDF reader accepts it.";
  if (value !== value.trim()) return "A password cannot start or end with a space.";
  if (again !== undefined && value !== String(again)) return "The two passwords do not match.";
  return "";
}

/** "Invoice.pdf" + "watermarked" → "Invoice watermarked.pdf", within the name limit. */
export function copyName(name, suffix) {
  const base = String(name ?? "")
    .trim()
    .replace(/\.(pdf|jpe?g|png|webp)$/i, "")
    .trim();
  const tail = ` ${suffix}`;
  return `${(base || "Document").slice(0, 96 - tail.length).trim()}${tail}.pdf`;
}
