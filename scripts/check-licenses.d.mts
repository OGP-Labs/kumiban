// Types for scripts/check-licenses.mjs (used by test/check-licenses.test.ts).
export type Verdict = "allowed" | "listed" | "denied";
export const ALLOWED: Set<string>;
export const LISTED: Set<string>;
export function classify(expr: unknown): Verdict;
export function checkLock(lock: { packages?: Record<string, { license?: unknown; version?: string; link?: boolean }> }): {
  denied: [string, string][];
  listed: [string, string][];
};
