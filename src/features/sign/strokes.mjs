// Signature geometry with no native dependencies, so it runs under node:test.
//
// A stroke is a flat list of points, [x0, y0, x1, y1, …]. The pad records
// strokes in its own pixels; normalizeSignature turns them into fractions of
// the signature's bounding box, which is what gets stored and what the native
// engine draws, so one signature can be placed at any size on any page.

export const MAX_STROKES = 400;
export const MAX_POINTS = 20000;
// A nearly flat line still needs a box tall enough to grab and to see.
const MIN_ASPECT = 0.4;
const MAX_ASPECT = 8;

const round = (value) => Math.round(value * 10000) / 10000;

/** Adds a point to a stroke unless the finger has barely moved. */
export function extendStroke(stroke, x, y, minDistance = 1.5) {
  const n = stroke.length;
  if (n >= 2 && Math.hypot(stroke[n - 2] - x, stroke[n - 1] - y) < minDistance) return stroke;
  return [...stroke, x, y];
}

/**
 * Crops strokes to their bounding box (with a little room for the pen's own
 * width) and returns them as fractions of that box, plus the box's
 * width/height. Null when nothing was drawn.
 */
export function normalizeSignature(strokes) {
  const drawn = (strokes ?? []).filter((stroke) => Array.isArray(stroke) && stroke.length >= 2);
  if (!drawn.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, points = 0;
  for (const stroke of drawn)
    for (let i = 0; i + 1 < stroke.length; i += 2) {
      const x = stroke[i], y = stroke[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      points++;
    }
  if (points < 2 || drawn.length > MAX_STROKES || points > MAX_POINTS) return null;
  const room = Math.max(right - left, bottom - top) * 0.05 + 2;
  let width = right - left + room * 2;
  let height = bottom - top + room * 2;
  // Grow the short side around the centre until the shape is within bounds.
  if (width / height > MAX_ASPECT) height = width / MAX_ASPECT;
  if (width / height < MIN_ASPECT) width = height * MIN_ASPECT;
  const originX = (left + right) / 2 - width / 2;
  const originY = (top + bottom) / 2 - height / 2;
  return {
    aspect: round(width / height),
    strokes: drawn.map((stroke) =>
      stroke.slice(0, stroke.length - (stroke.length % 2)).map((value, index) =>
        round(index % 2 === 0 ? (value - originX) / width : (value - originY) / height),
      ),
    ),
  };
}

/** Whether a stored value is a signature this version can draw. */
export function validSignature(value) {
  if (!value || typeof value !== "object") return false;
  const { aspect, strokes } = value;
  if (!Number.isFinite(aspect) || aspect < MIN_ASPECT - 0.01 || aspect > MAX_ASPECT + 0.01) return false;
  if (!Array.isArray(strokes) || !strokes.length || strokes.length > MAX_STROKES) return false;
  let points = 0;
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length % 2) return false;
    if (!stroke.every((v) => Number.isFinite(v) && v >= -0.5 && v <= 1.5)) return false;
    points += stroke.length / 2;
  }
  return points >= 2 && points <= MAX_POINTS;
}

/**
 * An SVG path for strokes scaled to width × height. Curves run through the
 * midpoints between samples, the same construction the native engine uses,
 * so the preview and the saved page match.
 */
export function strokesPath(strokes, width = 1, height = 1) {
  const f = (value) => Math.round(value * 100) / 100;
  let d = "";
  for (const stroke of strokes ?? []) {
    const count = Math.floor(stroke.length / 2);
    if (!count) continue;
    const x = (i) => stroke[i * 2] * width;
    const y = (i) => stroke[i * 2 + 1] * height;
    d += `M${f(x(0))} ${f(y(0))}`;
    if (count === 1) {
      // A dot: a zero-length line, which round caps turn into a circle.
      d += `L${f(x(0) + 0.01)} ${f(y(0))}`;
      continue;
    }
    for (let i = 1; i < count; i++)
      d += `Q${f(x(i - 1))} ${f(y(i - 1))} ${f((x(i - 1) + x(i)) / 2)} ${f((y(i - 1) + y(i)) / 2)}`;
    d += `L${f(x(count - 1))} ${f(y(count - 1))}`;
  }
  return d;
}

/**
 * The box a mark occupies on the page, as fractions of the page:
 * [x, y, width, height]. `width` is the share of the page width, `aspect`
 * the mark's own width/height, `pageRatio` the page's width/height. The box
 * is kept wholly on the page, shrinking first if it is too tall to fit.
 */
export function placeBox(centerX, centerY, width, aspect, pageRatio) {
  let w = Math.min(1, Math.max(0.04, width));
  let h = (w * pageRatio) / aspect;
  if (h > 1) {
    w /= h;
    h = 1;
  }
  const x = Math.min(1 - w, Math.max(0, centerX - w / 2));
  const y = Math.min(1 - h, Math.max(0, centerY - h / 2));
  return [x, y, w, h];
}
