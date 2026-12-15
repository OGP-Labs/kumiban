// SPDX-License-Identifier: FSL-1.1-MIT
// 1.17.0: a workspace's own Trello API key (Settings › Workspace › Import). Owners and admins only; checked with Trello
// once on save (a refused key isn't saved); sealed with ENCRYPTION_KEY's Trello key; the API returns only the last 4 characters;
// Connect Trello uses it before the server's TRELLO_API_KEY; audit rows without the key. No network: FakeTrello.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { auditLog, boards, workspaces } from "../src/server/db/schema.ts";
import { FakeTrello, httpTrello } from "../src/server/imports/trello.ts";
import { runImports } from "../src/server/imports/run.ts";
import { trelloKeyFor } from "../src/server/imports/trello-key.ts";
import { keyring, openValue } from "../src/server/secrets-key.ts";

type B = ReturnType<typeof browser>;
const MASTER = Buffer.alloc(32, 9); // test-only ENCRYPTION_KEY
const TRELLO_RING = keyring(MASTER, "trello")!;
// fake keys: 32 hex characters built from repeats, so they read as test values
const KEY = "a1".repeat(14) + "7c2f", OTHER = "b2".repeat(14) + "3210", SERVER = "5".repeat(32);
const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/trello-northwind.json", import.meta.url), "utf8"));

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}

test("Trello key: saved sealed after Trello accepts it; only the last 4 characters come back; change and remove are audited", async () => {
  const fake = new FakeTrello();
  const h = await harness({ encryptionKey: MASTER }, undefined, undefined, fake);
  const { b, workspaceId: ws } = await setUp(h);
  let cfg = (await b.get(`/api/workspaces/${ws}/imports`)).json;
  assert.equal(cfg.trello, null, "no workspace key and no server key: Connect Trello is off");
  assert.deepEqual(cfg.trelloKey, { key: null, serverKey: false, origin: "http://kumiban.test" });
  assert.equal((await b.post(`/api/workspaces/${ws}/imports/trello/boards`, { token: "t".repeat(64) })).json.error.code, "trello_off");

  const put = await b.put(`/api/workspaces/${ws}/trello-key`, { key: ` ${KEY} ` });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.equal(put.json.changed, false);
  assert.equal(put.json.trelloKey.key.last4, "7c2f");
  assert.equal(put.json.trelloKey.key.by, "Ana Ruiz");
  assert.deepEqual(fake.calls, ["checkKey:7c2f"], "checked with Trello once");
  // at rest: sealed ("v2."), opens with the derived Trello key to the key (round trip)
  const [w] = await h.db.select().from(workspaces).where(eq(workspaces.id, ws));
  assert.ok(w!.trelloKeyEnc!.startsWith("v2.") && !w!.trelloKeyEnc!.includes(KEY));
  assert.equal(openValue(TRELLO_RING, w!.trelloKeyEnc!), KEY);
  assert.equal(await trelloKeyFor({ db: h.db, env: h.env }, ws), KEY);

  cfg = (await b.get(`/api/workspaces/${ws}/imports`)).json;
  assert.match(cfg.trello.authorizeUrl, new RegExp(`key=${KEY}`), "Connect Trello is on with the workspace's key");
  // the key never shows in an API response; the one exception is the Trello sign-in address, which carries it to Trello
  // (as it always has for the server's key)
  for (const p of [`/api/workspaces/${ws}/imports`, `/api/workspaces/${ws}`, `/api/workspaces/${ws}/audit`, `/api/workspaces/${ws}/audit.csv`, "/api/me"]) {
    const r = await b.get(p);
    const { trello: _sign, ...rest } = typeof r.json === "object" && r.json ? r.json : { trello: null, text: r.json };
    assert.ok(!JSON.stringify(rest).includes(KEY.slice(0, 28)), p);
  }

  assert.equal((await b.put(`/api/workspaces/${ws}/trello-key`, { key: OTHER })).json.changed, true);
  assert.equal((await b.del(`/api/workspaces/${ws}/trello-key`)).json.trelloKey.key, null);
  const [after] = await h.db.select().from(workspaces).where(eq(workspaces.id, ws));
  assert.equal(after!.trelloKeyEnc, null);
  const rows = await h.db.select().from(auditLog).where(eq(auditLog.workspaceId, ws));
  const mine = rows.filter((r) => r.action.startsWith("trello_key")).map((r) => [r.action, r.target]).sort();
  assert.deepEqual(mine, [["trello_key_added", "7c2f"], ["trello_key_changed", "3210"], ["trello_key_removed", "3210"]]);
  const sec = (await b.get(`/api/workspaces/${ws}/audit?category=security`)).json;
  assert.equal(sec.entries.filter((e: { action: string }) => e.action.startsWith("trello_key")).length, 3, "in the Security category");
  assert.ok(!JSON.stringify(sec).includes(KEY.slice(0, 28)) && !JSON.stringify(sec).includes(OTHER.slice(0, 28)));
  await h.close();
});

test("Trello key: empty, not a key, refused by Trello, Trello down, no ENCRYPTION_KEY: nothing saved", async () => {
  const fake = new FakeTrello();
  fake.refused.add(KEY);
  const h = await harness({ encryptionKey: MASTER }, undefined, undefined, fake);
  const { b, workspaceId: ws } = await setUp(h);
  const put = (key: string) => b.put(`/api/workspaces/${ws}/trello-key`, { key });
  assert.match((await put("  ")).json.error.message, /^Paste the API key from Trello\.$/);
  assert.match((await put("a".repeat(64))).json.error.message, /^That isn’t a Trello API key\./);
  assert.deepEqual(fake.calls, [], "malformed keys never go to Trello");
  const refused = await put(KEY);
  assert.equal(refused.status, 400);
  assert.equal(refused.json.error.code, "trello_refused");
  assert.match(refused.json.error.message, /Trello refused this key, so it wasn’t saved\. .*http:\/\/kumiban\.test is in its Allowed origins\./);
  fake.down = true;
  assert.equal((await put(OTHER)).json.error.code, "trello_down");
  const [w] = await h.db.select().from(workspaces).where(eq(workspaces.id, ws));
  assert.equal(w!.trelloKeyEnc, null);
  assert.equal((await h.db.select().from(auditLog).where(eq(auditLog.workspaceId, ws))).filter((r) => r.action.startsWith("trello_key")).length, 0);
  await h.close();

  // without ENCRYPTION_KEY the server starts and Import works; saving a key says why it can't
  const h2 = await harness({}, undefined, undefined, new FakeTrello());
  const s2 = await setUp(h2);
  assert.equal(h2.env.encryptionKey, null);
  const r = await s2.b.put(`/api/workspaces/${s2.workspaceId}/trello-key`, { key: OTHER });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, "not_configured");
  assert.match(r.json.error.message, /ENCRYPTION_KEY/);
  assert.equal((await s2.b.get(`/api/workspaces/${s2.workspaceId}/imports`)).status, 200);
  await h2.close();
});

test("Trello key: members and guests can't see, set or remove it", async () => {
  const h = await harness({ encryptionKey: MASTER }, undefined, undefined, new FakeTrello());
  const { b, workspaceId: ws } = await setUp(h);
  assert.equal((await b.put(`/api/workspaces/${ws}/trello-key`, { key: KEY })).status, 200);
  const [board] = await h.db.select().from(boards).where(eq(boards.workspaceId, ws)).limit(1);
  const admin = await join(h, b, ws, "admin@example.test", "admin");
  const member = await join(h, b, ws, "member@example.test", "member");
  const guest = await join(h, b, ws, "guest@example.test", "guest", board!.id);
  for (const x of [member, guest]) {
    assert.equal((await x.put(`/api/workspaces/${ws}/trello-key`, { key: OTHER })).status, 403);
    assert.equal((await x.del(`/api/workspaces/${ws}/trello-key`)).status, 403);
    assert.equal((await x.get(`/api/workspaces/${ws}/imports`)).status, 403);
  }
  const [w] = await h.db.select().from(workspaces).where(eq(workspaces.id, ws));
  assert.equal(openValue(TRELLO_RING, w!.trelloKeyEnc!), KEY, "unchanged");
  // an admin can
  assert.equal((await admin.put(`/api/workspaces/${ws}/trello-key`, { key: OTHER })).json.trelloKey.key.by, "admin");
  await h.close();
});

test("Trello key: the workspace's key wins over the server's for the sign-in, the board list, the import and its files", async () => {
  const fake = new FakeTrello();
  fake.boardsById.set(FIXTURE.id, FIXTURE);
  const upload = FIXTURE.cards[1].attachments[0].url as string;
  fake.files.set(upload, { bytes: new TextEncoder().encode("%PDF-1.4 hi"), mime: "application/pdf" });
  const h = await harness({ encryptionKey: MASTER, trelloApiKey: SERVER }, undefined, undefined, fake);
  const { b, workspaceId: ws } = await setUp(h);
  let cfg = (await b.get(`/api/workspaces/${ws}/imports`)).json;
  assert.match(cfg.trello.authorizeUrl, new RegExp(`key=${SERVER}`), "no workspace key: the server's");
  assert.equal(cfg.trelloKey.serverKey, true);
  assert.equal((await b.put(`/api/workspaces/${ws}/trello-key`, { key: KEY })).status, 200);
  cfg = (await b.get(`/api/workspaces/${ws}/imports`)).json;
  assert.match(cfg.trello.authorizeUrl, new RegExp(`key=${KEY}`));
  const token = "t".repeat(64);
  await b.post(`/api/workspaces/${ws}/imports/trello/boards`, { token });
  const draft = (await b.post(`/api/workspaces/${ws}/imports/trello`, { token, boardIds: [FIXTURE.id] })).json.import;
  await b.post(`/api/imports/${draft.id}/start`, { boardIds: [FIXTURE.id] });
  await runImports({ db: h.db, env: h.env, storage: h.storage, mailer: h.mailer, now: h.clock.now, trello: fake });
  assert.ok(fake.keys.length >= 3 && fake.keys.every((k) => k === KEY), "boards, board and download all used the workspace's key");
  // removed: back to the server's key
  await b.del(`/api/workspaces/${ws}/trello-key`);
  assert.match((await b.get(`/api/workspaces/${ws}/imports`)).json.trello.authorizeUrl, new RegExp(`key=${SERVER}`));
  await h.close();
});

test("httpTrello.checkKey: \"invalid key\" is a refusal; a request for a token means a real key; busy or down throws", async () => {
  const seen: string[] = [];
  const answer = (status: number, body: string) => httpTrello((async (u: string | URL | Request) => { seen.push(String(u)); return new Response(body, { status }); }) as typeof fetch);
  assert.equal(await answer(401, "invalid key").checkKey(KEY), false);
  assert.equal(await answer(401, "unauthorized permission requested").checkKey(KEY), true);
  assert.equal(await answer(400, "invalid token").checkKey(KEY), true);
  await assert.rejects(answer(429, "rate limited").checkKey(KEY));
  await assert.rejects(answer(503, "").checkKey(KEY));
  assert.ok(seen.every((u) => u.startsWith("https://api.trello.com/1/members/me?") && !u.includes("token=")), "only Trello, with the key and no token");
});
