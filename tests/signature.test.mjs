import test from "node:test";
import assert from "node:assert/strict";
import {
  extendStroke,
  normalizeSignature,
  placeBox,
  strokesPath,
  validSignature,
} from "../src/features/sign/strokes.mjs";

test("a stroke ignores points where the finger barely moved", () => {
  let stroke = extendStroke([], 10, 10);
  stroke = extendStroke(stroke, 10.5, 10.5);
  stroke = extendStroke(stroke, 14, 10);
  assert.deepEqual(stroke, [10, 10, 14, 10]);
});

test("a signature is cropped to what was drawn and keeps its shape", () => {
  // 200 × 50 of ink somewhere in the middle of a large pad.
  const signature = normalizeSignature([[300, 400, 500, 450], [350, 420, 360, 425]]);
  assert.ok(signature);
  assert.ok(Math.abs(signature.aspect - 224 / 74) < 0.01, String(signature.aspect));
  const all = signature.strokes.flat();
  assert.ok(all.every((value) => value > 0 && value < 1));
  // The first point sits at the left edge plus the pen allowance, the second at the right.
  assert.ok(Math.abs(signature.strokes[0][0] - 12 / 224) < 0.001);
  assert.ok(Math.abs(signature.strokes[0][2] - 212 / 224) < 0.001);
  assert.ok(validSignature(signature));
  assert.ok(validSignature(JSON.parse(JSON.stringify(signature))));
});

test("a flat line or a tall scribble still gets a usable box", () => {
  const flat = normalizeSignature([[0, 100, 800, 100]]);
  assert.equal(flat.aspect, 8);
  assert.ok(Math.abs(flat.strokes[0][1] - 0.5) < 0.001);
  const tall = normalizeSignature([[100, 0, 100, 900]]);
  assert.equal(tall.aspect, 0.4);
  assert.ok(Math.abs(tall.strokes[0][0] - 0.5) < 0.001);
});

test("nothing drawn is no signature, and bad stored values are refused", () => {
  assert.equal(normalizeSignature([]), null);
  assert.equal(normalizeSignature([[5, 5]]), null);
  assert.equal(normalizeSignature([[1, 2, NaN, 4]]), null);
  assert.equal(validSignature(null), false);
  assert.equal(validSignature({ aspect: 2, strokes: [] }), false);
  assert.equal(validSignature({ aspect: 2, strokes: [[0.1, 0.2, 0.3]] }), false);
  assert.equal(validSignature({ aspect: 2, strokes: [[0.1, 0.2, 9, 0.4]] }), false);
  assert.equal(validSignature({ aspect: 99, strokes: [[0.1, 0.2, 0.3, 0.4]] }), false);
});

test("the preview path follows the same midpoint curves as the engine", () => {
  assert.equal(strokesPath([[0, 0, 1, 0, 1, 1]], 100, 50), "M0 0Q0 0 50 0Q100 0 100 25L100 50");
  assert.equal(strokesPath([[0.5, 0.5]], 10, 10), "M5 5L5.01 5");
  assert.equal(strokesPath([]), "");
});

test("a placed mark stays on the page", () => {
  // A4 portrait page, a 3:1 signature a third of the page wide, centred.
  const [x, y, w, h] = placeBox(0.5, 0.5, 1 / 3, 3, 595 / 842);
  assert.ok(Math.abs(w - 1 / 3) < 1e-9 && Math.abs(h - (1 / 3) * (595 / 842) / 3) < 1e-9);
  assert.ok(Math.abs(x + w / 2 - 0.5) < 1e-9 && Math.abs(y + h / 2 - 0.5) < 1e-9);
  // Dragged past the bottom-right corner: clamped inside.
  const corner = placeBox(2, 2, 0.4, 3, 595 / 842);
  assert.ok(Math.abs(corner[0] + corner[2] - 1) < 1e-9 && Math.abs(corner[1] + corner[3] - 1) < 1e-9);
  const origin = placeBox(-1, -1, 0.4, 3, 595 / 842);
  assert.deepEqual(origin.slice(0, 2), [0, 0]);
  // Too tall for a wide page: shrunk to fit the height, shape kept.
  const tall = placeBox(0.5, 0.5, 1, 0.4, 2);
  assert.equal(tall[3], 1);
  assert.ok(Math.abs((tall[2] * 2) / tall[3] - 0.4) < 1e-9);
});
