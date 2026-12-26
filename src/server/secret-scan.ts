// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.6: text that looks like a secret (an API key, token or private key) is never saved. People's writes (http.ts body())
// and agents' tool inputs (agents/core.ts parseInput) both pass through findSecretIn; a match blocks the save with a message
// that names the kind of secret and says what to write instead. Patterns are the providers' own published prefixes, kept
// narrow so ordinary text doesn't trip them.

const PATTERNS: [kind: string, re: RegExp][] = [
  ["a private key", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/],
  ["a Stripe secret key", /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}/],
  ["a Stripe webhook secret", /\bwhsec_[A-Za-z0-9]{20,}/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["an AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["an Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["an OpenAI API key", /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/],
  ["a Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["a Kumiban agent token", /\bkbn_[0-9A-Za-z]{32}\b/],
];

/** The kind of secret in this text, or null. */
export function findSecret(text: string): string | null {
  for (const [kind, re] of PATTERNS) if (re.test(text)) return kind;
  return null;
}

/** Walks a parsed request body or tool input; returns the first secret found and the field it was in. `skip` names fields
 *  that are file data (base64), not text. */
export function findSecretIn(value: unknown, skip: ReadonlySet<string> = SKIP, path = ""): { kind: string; field: string } | null {
  if (typeof value === "string") { const kind = findSecret(value); return kind ? { kind, field: path || "text" } : null; }
  if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) { const r = findSecretIn(value[i], skip, path ? `${path}.${i}` : String(i)); if (r) return r; } return null; }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) { if (skip.has(k)) continue; const r = findSecretIn(v, skip, path ? `${path}.${k}` : k); if (r) return r; }
  }
  return null;
}
const SKIP = new Set(["base64"]);

export function secretMessage(kind: string): string {
  return `This looks like ${kind}. Remove it and save again. Name where the secret lives instead (for example "STRIPE_SECRET_KEY in Railway").`;
}

// People's writes that are scanned: cards, checklists, comments, decisions, lists, labels, proposals, boards, chat and memory.
// Settings, sign-in, imports, webhooks, Slack, billing and agent setup are not: some of those fields hold real keys on purpose.
const SCANNED = /^\/api\/(?:cards|checklists|checklist-items|comments|decisions|lists|labels|proposals|boards)\/|^\/api\/workspaces\/[^/]+\/(?:chat|memory|boards)(?:\/|$)/;
export const scansPath = (path: string) => SCANNED.test(path);
