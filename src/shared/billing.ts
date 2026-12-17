// SPDX-License-Identifier: FSL-1.1-MIT
// Plan values the server enforces and the web app shows (SPEC §6b): one home for each.

// Pro, per billed person (owner, admins, members). The amounts Stripe charges come from the prices found by lookup key
// (src/server/stripe.ts); these are the same numbers for the screens.
export const PRO_PRICE = { month: 10, year: 100 } as const;
export type Interval = keyof typeof PRO_PRICE;
export const LOOKUP_KEYS: Record<Interval, string> = { month: "kumiban_pro_monthly", year: "kumiban_pro_yearly" };

// per-file upload limit while billing is on (SPEC §6b Plans); billing off uses MAX_UPLOAD_MB
export const FREE_UPLOAD_MB = 10;
export const PRO_UPLOAD_MB = 250;

// roles that are billed seats on Pro; guests and agents never are
export const BILLED_ROLES = ["owner", "admin", "member"] as const;
export const isBilledRole = (r: string) => (BILLED_ROLES as readonly string[]).includes(r);

export const PAST_DUE_GRACE_DAYS = 7; // Stripe retries for 7 days, then the workspace moves to Free (scenario 8)

// the email's domain, lower-cased; "" when there isn't exactly one "@" followed by a domain
export function emailDomain(email: string): string {
  const parts = email.trim().toLowerCase().split("@");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return "";
  return parts[1];
}
// exact domain match only: "x.example" never matches "evil-x.example", "x.example.evil" or "sub.x.example"
export const domainExempt = (email: string, domains: readonly string[]) => {
  const d = emailDomain(email);
  return !!d && domains.includes(d);
};

export const READ_ONLY_MESSAGE = "Board is read-only on the Free plan";
