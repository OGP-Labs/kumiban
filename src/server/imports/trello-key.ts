// SPDX-License-Identifier: FSL-1.1-MIT
// The Trello API key behind Connect Trello (1.17.0, SPEC "Import from Trello" › Source): the workspace's own key when an
// owner or admin saved one (sealed with the key derived from ENCRYPTION_KEY), else this server's TRELLO_API_KEY, else none and only the
// JSON export works. The key itself never leaves the server: the API shows its last 4 characters and who added it.
import { eq } from "drizzle-orm";
import type { Deps } from "../http.ts";
import { users, workspaces } from "../db/schema.ts";
import { keyring, openValue, sealValue } from "../secrets-key.ts";
import type { Keyring } from "../secrets-key.ts";

type D = Pick<Deps, "db" | "env">;

// a Trello API key: 32 hex characters (Authorization › Trello Auth); the app's Secret is longer
export const TRELLO_KEY = /^[0-9a-f]{32}$/i;

// only ENCRYPTION_KEY's Trello key: there is no older variable for these
export const trelloRing = (env: D["env"]): Keyring | null => keyring(env.encryptionKey, "trello");
export const sealTrelloKey = (k: Keyring, key: string) => sealValue(k, key);

// the key Connect Trello uses in this workspace, or null when it is off there
export async function trelloKeyFor(d: D, workspaceId: string): Promise<string | null> {
  const [w] = await d.db.select({ enc: workspaces.trelloKeyEnc }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (w?.enc) {
    // ENCRYPTION_KEY missing or changed: the saved key can't be read, so the server's key (if any) stands in until an
    // owner or admin saves theirs again (docs/self-hosting.md)
    const ring = trelloRing(d.env);
    if (ring) try { return openValue(ring, w.enc); } catch { /* unreadable: below */ }
    console.error(JSON.stringify({ level: "error", msg: "workspace Trello key unreadable: check ENCRYPTION_KEY", workspaceId }));
  }
  return d.env.trelloApiKey || null;
}

// what Settings › Workspace › Import shows: the saved key's last 4 characters, who added it and when; whether this
// server has a key of its own; and the address to add to the key's Allowed origins
export async function trelloKeyStatus(d: D, workspaceId: string) {
  const [w] = await d.db.select({ enc: workspaces.trelloKeyEnc, last4: workspaces.trelloKeyLast4, at: workspaces.trelloKeyAt, by: users.name })
    .from(workspaces).leftJoin(users, eq(users.id, workspaces.trelloKeyBy)).where(eq(workspaces.id, workspaceId));
  let origin = d.env.appUrl;
  try { origin = new URL(d.env.appUrl).origin; } catch { /* APP_URL as given */ }
  return {
    key: w?.enc ? { last4: w.last4 ?? "", by: w.by ?? null, at: w.at } : null,
    serverKey: !!d.env.trelloApiKey,
    origin,
  };
}
