// SPDX-License-Identifier: FSL-1.1-MIT
// Secrets at rest (1.17.0): one ENCRYPTION_KEY, with a key of its own per purpose derived from it (HKDF-SHA256, info
// "kumiban/<purpose>/v1"), so a Slack token, a GitHub installation, a webhook secret and a workspace's Trello key are
// still sealed apart. Values sealed with a derived key are "v2.<iv>.<tag>.<data>"; the older per-integration keys
// (SLACK_TOKEN_KEY, GITHUB_TOKEN_KEY, WEBHOOK_SECRET_KEY) sealed "v1.<iv>.<tag>.<data>", which still opens while that
// variable is set. New values use the derived key when ENCRYPTION_KEY is set, else the old key, so a server that keeps
// its old env works as before. src/server/secrets-rekey.ts moves v1 values to v2.
import crypto from "node:crypto";

export type Purpose = "trello" | "slack" | "github" | "webhooks";
// v2: the key derived from ENCRYPTION_KEY; v1: the purpose's old variable. At least one is set.
export interface Keyring { v1: Buffer | null; v2: Buffer | null }
// a plain Buffer is an old (v1) key: how tests and older callers hand one in
export type SealKey = Keyring | Buffer;

export const deriveKey = (master: Buffer, purpose: Purpose) => Buffer.from(crypto.hkdfSync("sha256", master, Buffer.alloc(0), `kumiban/${purpose}/v1`, 32));

// the keys for one purpose, or null when neither ENCRYPTION_KEY nor the old variable is set
export function keyring(master: Buffer | null, purpose: Purpose, old: Buffer | null = null): Keyring | null {
  if (!master && !old) return null;
  return { v1: old, v2: master ? deriveKey(master, purpose) : null };
}

export const ringOf = (k: SealKey): Keyring => (Buffer.isBuffer(k) ? { v1: k, v2: null } : k);
// the key that signs short-lived states (OAuth): the derived one when there is one
export const signingKey = (k: SealKey): Buffer => { const r = ringOf(k); return (r.v2 ?? r.v1) as Buffer; };
export const isCurrent = (sealed: string) => sealed.startsWith("v2.");

function sealRaw(key: Buffer, tag: "v1" | "v2", plain: string) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [tag, iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

// new values: the derived key when there is one, else the old key
export function sealValue(k: SealKey, plain: string): string {
  const r = ringOf(k);
  if (r.v2) return sealRaw(r.v2, "v2", plain);
  if (r.v1) return sealRaw(r.v1, "v1", plain);
  throw new Error("no key to seal with");
}

// throws when the value isn't sealed, or its key isn't set or doesn't open it
export function openValue(k: SealKey, sealed: string): string {
  const r = ringOf(k), [v, iv, tag, data] = sealed.split(".");
  const key = v === "v2" ? r.v2 : v === "v1" ? r.v1 : null;
  if (!key || !iv || !tag || !data) throw new Error("not a sealed value, or its key isn't set");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}
