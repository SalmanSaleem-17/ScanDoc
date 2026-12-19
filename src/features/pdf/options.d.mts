export type PageSizeId = "a4" | "letter" | "legal" | "a5" | "fit";
export type MarginId = "none" | "narrow" | "normal" | "wide";
export const PAGE_SIZES: readonly { id: PageSizeId; title: string; detail: string }[];
export const MARGINS: readonly { id: MarginId; title: string; points: number }[];
export function marginPoints(id: MarginId): number;
export const PASSWORD_MIN: number;
export const PASSWORD_MAX: number;
export function passwordProblem(password: string, again?: string): string;
export function copyName(name: string, suffix: string): string;
