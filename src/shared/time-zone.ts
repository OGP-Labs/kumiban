// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: people's time zones (one per person, users.time_zone). Only the IANA name is ever stored or sent.

// an IANA zone name this runtime knows ("Asia/Kolkata", "UTC"), trimmed; null for anything else
export function validZone(tz: unknown): string | null {
  if (typeof tz !== "string") return null;
  const z = tz.trim();
  // Area/City only, plus UTC: abbreviations like "IST" or "EST" are ambiguous even where the runtime accepts them
  if (!z || z.length > 64 || (z !== "UTC" && !/^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+)+$/.test(z))) return null;
  try { new Intl.DateTimeFormat("en-US", { timeZone: z }); return z; } catch { return null; }
}

// the browser's zone (the web app sends it on load when it differs from the stored one)
export function browserZone(): string | null {
  try { return validZone(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return null; }
}

// every zone the runtime lists, with the current one and UTC first-listed when missing (Settings › Account)
export function zoneList(cur: string | null): string[] {
  let all: string[] = [];
  try { all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { /* old runtimes */ }
  return [...new Set([...(cur ? [cur] : []), "UTC", ...all])];
}
