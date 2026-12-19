export type Stroke = number[];
export type Signature = { aspect: number; strokes: Stroke[] };
export const MAX_STROKES: number;
export const MAX_POINTS: number;
export function extendStroke(stroke: Stroke, x: number, y: number, minDistance?: number): Stroke;
export function normalizeSignature(strokes: Stroke[]): Signature | null;
export function validSignature(value: unknown): value is Signature;
export function strokesPath(strokes: Stroke[], width?: number, height?: number): string;
export function placeBox(
  centerX: number,
  centerY: number,
  width: number,
  aspect: number,
  pageRatio: number,
): [number, number, number, number];
