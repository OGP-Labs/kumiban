// SPDX-License-Identifier: FSL-1.1-MIT
// Passwords: argon2id (SPEC §11), at least 8 characters, not a known breached password.
import crypto from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

let ARGON = { algorithm: 2 as const, memoryCost: 19456, timeCost: 2, parallelism: 1 }; // 2 = argon2id (OWASP minimum)
// Tests only (test/helpers.ts): a 1 MiB, one-pass argon2id cost, so signing up and in takes about a millisecond
// instead of tens of milliseconds. Hashes record their own parameters, so verifying works either way. Refused in
// production.
export function cheapPasswordsForTests() {
  if (process.env.NODE_ENV === "production") throw new Error("cheapPasswordsForTests is for tests only");
  ARGON = { ...ARGON, memoryCost: 1024, timeCost: 1 };
}

export const hashPassword = (pw: string): Promise<string> => hash(pw, ARGON);
export async function checkPassword(stored: string | null, pw: string): Promise<boolean> {
  if (!stored) { await hash(pw, ARGON); return false; } // same work either way, so timing doesn't tell
  try { return await verify(stored, pw); } catch { return false; }
}
// spend the same time when there is no such account
export const DUMMY_HASH_WORK = (pw: string): Promise<boolean> => checkPassword(null, pw);

// the most common breached passwords, checked locally so self-hosted installs need no third-party request
const COMMON = new Set(["password", "password1", "password123", "12345678", "123456789", "1234567890", "qwertyuiop", "qwerty123", "11111111", "00000000",
  "iloveyou", "sunshine", "princess", "football", "baseball", "welcome1", "letmein1", "abc12345", "admin123", "passw0rd", "trustno1", "superman",
  "starwars", "whatever", "dragon12", "monkey12", "michael1", "shadow12", "computer", "internet", "kumiban1", "changeme", "1q2w3e4r", "zaq12wsx"]);

export type PasswordProblem = "too_short" | "too_long" | "breached";

export async function passwordProblem(pw: string, opts: { pwnedCheck: boolean; fetchImpl?: typeof fetch }): Promise<PasswordProblem | null> {
  if (pw.length < 8) return "too_short";
  if (pw.length > 256) return "too_long";
  if (COMMON.has(pw.toLowerCase())) return "breached";
  if (opts.pwnedCheck) {
    // k-anonymity: only the first 5 hex chars of the SHA-1 leave the server
    const h = crypto.createHash("sha1").update(pw).digest("hex").toUpperCase();
    try {
      const r = await (opts.fetchImpl || fetch)(`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`, { headers: { "add-padding": "true" }, signal: AbortSignal.timeout(3000) });
      if (r.ok && (await r.text()).split("\n").some((l) => l.startsWith(h.slice(5) + ":") && !l.trim().endsWith(":0"))) return "breached";
    } catch { /* the check is best-effort: if the service is down, the password is allowed */ }
  }
  return null;
}
