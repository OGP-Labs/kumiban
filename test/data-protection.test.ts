// SPDX-License-Identifier: FSL-1.1-MIT
// Data protection: a deleted workspace's files leave storage (with retries), errors and email failures are logged without
// customer content, retention jobs clear old rows, and the client address can come from a trusted CDN header. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm";
import { browser, harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agents, attachments, auditLog, boards, decisionMessages, decisions, emailTokens, imports, invitations, notifications, sessions, storageDeletions, users, webhookDeliveries, webhooks, workspaceExports } from "../src/server/db/schema.ts";
import { settleBackground, sendQuiet } from "../src/server/email/send.ts";
import type { Mailer } from "../src/server/email/index.ts";
import { removeFiles, removeQueued, queueFiles, LATE_SWEEP_MS } from "../src/server/storage-deletions.ts";
import type { Storage } from "../src/server/storage.ts";
import { purgeDeleted } from "../src/server/purge.ts";
import { runRetention, AUDIT_KEEP_MS, EXPORT_KEEP_MS, IMPORT_KEEP_MS, INVITE_KEEP_MS, NOTIFICATION_KEEP_MS, NOTIFICATION_READ_KEEP_MS, SESSION_GRACE_MS, UNVERIFIED_KEEP_MS, WEBHOOK_DELIVERY_KEEP_MS } from "../src/server/retention.ts";
import { runDue } from "../src/server/jobs.ts";
import { dsnReporter, safeError } from "../src/server/observe.ts";
import { ip } from "../src/server/http.ts";
import { readEnv } from "../src/server/env.ts";

const DAY = 86400e3;
const blobs = (h: H) => (h.storage as unknown as { blobs: { map: Map<string, Uint8Array> } }).blobs.map;
const put = (h: H, key: string) => h.storage.put(key, new Uint8Array([1, 2, 3]), "application/octet-stream");

// a workspace with one of every kind of stored file
async function filled(h: H, ws: string, userId: string) {
  const [b] = await h.db.select().from(boards).where(eq(boards.workspaceId, ws));
  const now = h.clock.now();
  const keys = { file: `${ws}/${b!.id}/f1`, thumb: `${ws}/${b!.id}/f1.thumb`, bg: `${ws}/${b!.id}/bg`, pic: `agents/${ws}/a1/p.webp`, exp: `exports/${ws}/e1.json`, stray: `${ws}/import-x/left-behind` };
  for (const k of Object.values(keys)) await put(h, k);
  await h.db.insert(attachments).values([
    { workspaceId: ws, boardId: b!.id, purpose: "card", uploaderType: "user", uploaderId: userId, fileName: "plan.pdf", mime: "application/pdf", size: 3, storageKey: keys.file, previewKey: keys.thumb, status: "ready", createdAt: now },
    { workspaceId: ws, boardId: b!.id, purpose: "background", uploaderType: "user", uploaderId: userId, fileName: "bg.png", mime: "image/png", size: 3, storageKey: keys.bg, status: "ready", createdAt: now },
  ]);
  await h.db.insert(agents).values({ workspaceId: ws, ownerId: userId, name: "Helper", initials: "H", client: "rest", auth: "token", pictureKey: keys.pic });
  await h.db.insert(workspaceExports).values({ workspaceId: ws, userId, status: "done", fileKey: keys.exp, finishedAt: now, expiresAt: new Date(now.getTime() + 7 * DAY) });
  return keys;
}

test("deleting a workspace removes every file it stored, including ones no row knew about", async () => {
  const h = await harness();
  const { b, workspaceId: ws, user } = await setUp(h);
  const keep = "other-workspace/file";
  await put(h, keep);
  const keys = await filled(h, ws, user.id);
  assert.equal((await b.del(`/api/workspaces/${ws}`, { confirm: "Northwind" })).status, 200);
  await settleBackground();
  for (const k of Object.values(keys)) assert.equal(blobs(h).has(k), false, `${k} is gone`);
  assert.ok(blobs(h).has(keep), "other files stay");
  // only the second sweep of the folders (a day later) is still queued
  const left = await h.db.select().from(storageDeletions);
  assert.equal(left.length, 3);
  assert.ok(left.every((r) => r.prefix && r.nextAt.getTime() === h.clock.now().getTime() + LATE_SWEEP_MS));
  // a file written after the delete (an export that was running) goes with the late sweep
  await put(h, `exports/${ws}/late.json`);
  h.clock.advance(LATE_SWEEP_MS);
  await removeQueued(h.db, h.storage, h.clock.now());
  assert.equal(blobs(h).has(`exports/${ws}/late.json`), false);
  assert.equal((await h.db.select().from(storageDeletions)).length, 0);
  await h.close();
});

test("deleting an account removes the files of the workspaces only that person was in", async () => {
  const h = await harness();
  await setUp(h);
  const me = browser(h);
  assert.equal((await me.post("/api/auth/signup", { name: "Lena Fischer", email: "lena@example.test", password: "another long passphrase" })).status, 201);
  const w = await me.post("/api/workspaces", { name: "Solo" });
  assert.equal(w.status, 201);
  const [u] = await h.db.select().from(users).where(eq(users.email, "lena@example.test"));
  const keys = await filled(h, w.json.workspace.id, u!.id);
  assert.equal((await me.del("/api/me", { password: "another long passphrase" })).status, 200);
  await settleBackground();
  for (const k of Object.values(keys)) assert.equal(blobs(h).has(k), false, `${k} is gone`);
  await h.close();
});

test("a file the store fails to remove stays queued and is retried; a file still in use is never removed", async () => {
  const h = await harness();
  const { workspaceId: ws, user } = await setUp(h);
  let failures = 1;
  const flaky: Storage = { ...h.storage, async remove(k) { if (failures-- > 0) throw new Error("store unavailable"); return h.storage.remove(k); } };
  await put(h, "gone/one");
  const r1 = await removeFiles(h.db, flaky, ["gone/one"], h.clock.now());
  assert.deepEqual(r1, { filesRemoved: 0, fileRemovalsFailed: 1 });
  const [row] = await h.db.select().from(storageDeletions);
  assert.equal(row!.attempts, 1);
  assert.ok(row!.nextAt > h.clock.now(), "tried again later");
  assert.match(row!.lastError ?? "", /store unavailable/);
  assert.deepEqual(await removeQueued(h.db, flaky, h.clock.now()), { filesRemoved: 0, fileRemovalsFailed: 0 }, "not due yet");
  h.clock.advance(5 * 60e3);
  assert.deepEqual(await removeQueued(h.db, flaky, h.clock.now()), { filesRemoved: 1, fileRemovalsFailed: 0 });
  assert.equal(blobs(h).has("gone/one"), false);
  // in use by an attachment: the queue row is dropped, the file stays
  const keys = await filled(h, ws, user.id);
  await queueFiles(h.db, [keys.file, keys.pic], h.clock.now());
  assert.deepEqual(await removeQueued(h.db, h.storage, h.clock.now()), { filesRemoved: 0, fileRemovalsFailed: 0 });
  assert.ok(blobs(h).has(keys.file) && blobs(h).has(keys.pic));
  assert.equal((await h.db.select().from(storageDeletions)).length, 0);
  // a folder of a workspace that still exists is never swept
  await queueFiles(h.db, [`${ws}/`], h.clock.now(), { prefix: true });
  await removeQueued(h.db, h.storage, h.clock.now());
  assert.ok(blobs(h).has(keys.file));
  await assert.rejects(h.storage.removePrefix(""), /bad storage prefix/);
  await assert.rejects(h.storage.removePrefix("../"), /bad storage prefix/);
  await h.close();
});

test("purge: files of gone decisions, replaced board photos and deleted thread messages go after 30 days", async () => {
  const h = await harness();
  const { workspaceId: ws, user } = await setUp(h);
  const [b] = await h.db.select().from(boards).where(eq(boards.workspaceId, ws));
  const now = h.clock.now();
  const base = { workspaceId: ws, boardId: b!.id, uploaderType: "user" as const, uploaderId: user.id, mime: "image/png", size: 3, status: "ready" as const, createdAt: now };
  for (const k of ["orphan", "old-bg", "current-bg"]) await put(h, `${ws}/${b!.id}/${k}`);
  await h.db.insert(attachments).values([
    { ...base, purpose: "decision", decisionId: crypto.randomUUID(), fileName: "o.png", storageKey: `${ws}/${b!.id}/orphan` },
    { ...base, purpose: "background", fileName: "old.png", storageKey: `${ws}/${b!.id}/old-bg` },
  ]);
  const [cur] = await h.db.insert(attachments).values({ ...base, purpose: "background", fileName: "cur.png", storageKey: `${ws}/${b!.id}/current-bg` }).returning();
  await h.db.update(boards).set({ background: { kind: "image", value: cur!.id } }).where(eq(boards.id, b!.id));
  const [dec] = await h.db.insert(decisions).values({ workspaceId: ws, boardId: b!.id, fromType: "user", fromId: user.id, toId: user.id, title: "Pick a layout" }).returning();
  await h.db.insert(decisionMessages).values([
    { workspaceId: ws, decisionId: dec!.id, authorType: "user", authorId: user.id, body: "deleted", deletedAt: now },
    { workspaceId: ws, decisionId: dec!.id, authorType: "user", authorId: user.id, body: "kept" },
  ]);
  assert.equal((await purgeDeleted(h.db, new Date(now.getTime() + 29 * DAY), h.storage)).rows, 1, "only the orphaned file before 30 days");
  const r = await purgeDeleted(h.db, new Date(now.getTime() + 31 * DAY), h.storage);
  assert.equal(r.rows, 2, "the replaced photo and the deleted message");
  assert.deepEqual([...blobs(h).keys()].filter((k) => k.startsWith(ws)), [`${ws}/${b!.id}/current-bg`]);
  assert.deepEqual((await h.db.select().from(decisionMessages)).map((m) => m.body), ["kept"]);
  await h.close();
});

test("errors are logged without query parameters; failed emails without their subject", async () => {
  const secret = "Acquisition of Contoso, board deck v3";
  const err = new DrizzleQueryError("insert into decisions (title) values ($1)", [secret, "ana@example.test"], Object.assign(new Error("duplicate key value violates unique constraint \"x\""), { code: "23505", detail: `Key (title)=(${secret}) already exists.` }));
  const text = safeError(err, { stack: true });
  assert.doesNotMatch(text, /Contoso|ana@example/);
  assert.match(text, /insert into decisions \(title\) values \(\$1\)/, "the SQL stays");
  assert.match(text, /caused by: Error \[23505\]: duplicate key/);
  assert.match(safeError(new Error('invalid input syntax for type uuid: "secret-value"')), /uuid: \[redacted\]$/);
  assert.match(safeError(new Error("550 mailbox lena@example.test unavailable")), /…@example\.test/);

  const lines: string[] = [];
  const orig = { log: console.log, error: console.error };
  console.log = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  try {
    // a job that fails with a query error
    const h = await harness();
    await runDue(h.db, [{ name: "boom", everyMs: 0, run: async () => { throw err; } }], h.clock.now());
    await h.close();
    // an email that can't be sent
    const broken: Mailer = { async send() { throw new Error("connection refused"); } };
    assert.equal(await sendQuiet(broken, { to: "lena@example.test", subject: `Waiting on you: ${secret}`, html: "", text: "" }), false);
  } finally { console.log = orig.log; console.error = orig.error; }
  const all = lines.join("\n");
  assert.match(all, /job failed/);
  assert.match(all, /email failed/);
  assert.match(all, /"toDomain":"example.test"/);
  assert.doesNotMatch(all, /Contoso|lena@|ana@/);

  // error reports carry no parameters, in the message or the stack frames
  const sent: string[] = [];
  dsnReporter("https://k@errors.example.test/1", (async (_u: string, init: RequestInit) => { sent.push(String(init.body)); return new Response("{}"); }) as unknown as typeof fetch).report(err);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0]!, /Contoso|ana@example/);
});

test("retention: old sessions, links, invitations, notifications, deliveries, audit entries, imports and exports go", async () => {
  const h = await harness();
  const { workspaceId: ws, user } = await setUp(h);
  const now = h.clock.now(), ago = (ms: number, extra = 0) => new Date(now.getTime() - ms - extra);
  const run = () => runRetention(h.db, now, { unverifiedAccounts: false });
  await h.db.delete(sessions);
  await h.db.insert(sessions).values([
    { id: "old", userId: user.id, expiresAt: ago(SESSION_GRACE_MS, 60e3) },
    { id: "just-expired", userId: user.id, expiresAt: ago(60e3) },
    { id: "live", userId: user.id, expiresAt: new Date(now.getTime() + DAY) },
  ]);
  await h.db.insert(emailTokens).values([
    { userId: user.id, kind: "verify", tokenHash: "t1", email: "a@example.test", expiresAt: ago(2 * DAY) },
    { userId: user.id, kind: "reset", tokenHash: "t2", email: "a@example.test", expiresAt: new Date(now.getTime() + DAY), usedAt: ago(2 * DAY) },
    { userId: user.id, kind: "reset", tokenHash: "t3", email: "a@example.test", expiresAt: new Date(now.getTime() + DAY) },
  ]);
  const inv = { workspaceId: ws, role: "member" as const, invitedBy: user.id, createdAt: ago(60 * DAY) };
  await h.db.insert(invitations).values([
    { ...inv, email: "x1@example.test", tokenHash: "i1", expiresAt: ago(INVITE_KEEP_MS, DAY) },
    { ...inv, email: "x2@example.test", tokenHash: "i2", expiresAt: ago(INVITE_KEEP_MS, -DAY) },
    { ...inv, email: "x3@example.test", tokenHash: "i3", expiresAt: new Date(now.getTime() + DAY), revokedAt: ago(INVITE_KEEP_MS, DAY) },
    { ...inv, email: "x4@example.test", tokenHash: "i4", expiresAt: ago(40 * DAY), acceptedAt: ago(10 * DAY) },
  ]);
  const n = { workspaceId: ws, userId: user.id, type: "mention" as const, actorType: "user" as const, text: "x" };
  await h.db.insert(notifications).values([
    { ...n, text: "read-old", createdAt: ago(NOTIFICATION_READ_KEEP_MS, DAY), readAt: ago(NOTIFICATION_READ_KEEP_MS) },
    { ...n, text: "unread-old", createdAt: ago(NOTIFICATION_READ_KEEP_MS, DAY) },
    { ...n, text: "unread-ancient", createdAt: ago(NOTIFICATION_KEEP_MS, DAY) },
    { ...n, text: "read-recent", createdAt: ago(DAY), readAt: ago(DAY) },
  ]);
  const [hook] = await h.db.insert(webhooks).values({ workspaceId: ws, url: "https://hooks.example.test/x", events: ["card.created"], secret: "s" }).returning();
  const dl = { webhookId: hook!.id, workspaceId: ws, event: "card.created" as const, payload: {}, nextAt: now };
  await h.db.insert(webhookDeliveries).values([
    { ...dl, status: "ok", createdAt: ago(WEBHOOK_DELIVERY_KEEP_MS, DAY) },
    { ...dl, status: "failed", createdAt: ago(WEBHOOK_DELIVERY_KEEP_MS, DAY) },
    { ...dl, status: "ok", createdAt: ago(DAY) },
  ]);
  await h.db.delete(auditLog);
  await h.db.insert(auditLog).values([
    { workspaceId: ws, actorType: "user", actorId: user.id, action: "old", createdAt: ago(AUDIT_KEEP_MS, DAY) },
    { workspaceId: crypto.randomUUID(), actorType: "user", actorId: user.id, action: "deleted-workspace-old", createdAt: ago(AUDIT_KEEP_MS, DAY) },
    { workspaceId: ws, actorType: "user", actorId: user.id, action: "recent", createdAt: ago(DAY) },
  ]);
  await h.db.insert(imports).values([
    { workspaceId: ws, source: "json", status: "failed", payload: [{ secret: true }], finishedAt: ago(IMPORT_KEEP_MS, DAY) },
    { workspaceId: ws, source: "json", status: "done", finishedAt: ago(DAY) },
  ]);
  await put(h, `exports/${ws}/old.json`);
  await h.db.insert(workspaceExports).values([
    { workspaceId: ws, userId: user.id, status: "done", fileKey: `exports/${ws}/old.json`, finishedAt: ago(EXPORT_KEEP_MS, DAY) },
    { workspaceId: ws, userId: user.id, status: "failed", finishedAt: ago(DAY) },
  ]);

  const out = await run();
  assert.deepEqual(out, { sessions: 1, emailTokens: 2, invitations: 2, notifications: 2, webhookDeliveries: 2, auditLog: 2, imports: 1, exports: 1, chat: 0, agentEvents: 0, events: 0, githubDeliveries: 0, activity: 0, inviteRequests: 0, unverifiedAccounts: 0 });
  assert.deepEqual((await h.db.select().from(sessions)).map((s) => s.id).sort(), ["just-expired", "live"]);
  assert.deepEqual((await h.db.select().from(emailTokens)).map((t) => t.tokenHash), ["t3"]);
  assert.deepEqual((await h.db.select().from(invitations)).map((i) => i.email).sort(), ["x2@example.test", "x4@example.test"]);
  assert.deepEqual((await h.db.select().from(notifications)).map((x) => x.text).sort(), ["read-recent", "unread-old"]);
  assert.equal((await h.db.select().from(webhookDeliveries)).length, 1);
  assert.deepEqual((await h.db.select().from(auditLog)).map((a) => a.action), ["recent"]);
  assert.equal((await h.db.select().from(imports)).length, 1);
  assert.equal((await h.db.select().from(workspaceExports)).length, 1);
  await removeQueued(h.db, h.storage, now);
  assert.equal(blobs(h).has(`exports/${ws}/old.json`), false, "the export's file went with its row");
  assert.deepEqual(await run(), { sessions: 0, emailTokens: 0, invitations: 0, notifications: 0, webhookDeliveries: 0, auditLog: 0, imports: 0, exports: 0, chat: 0, agentEvents: 0, events: 0, githubDeliveries: 0, activity: 0, inviteRequests: 0, unverifiedAccounts: 0 });
  await h.close();
});

test("retention: accounts never verified are deleted after 30 days only when they hold nothing", async () => {
  const h = await harness();
  await setUp(h);
  const signup = async (name: string, email: string) => {
    const b = browser(h, `203.0.113.${Math.floor(Math.random() * 200) + 2}`);
    assert.equal((await b.post("/api/auth/signup", { name, email, password: "a long passphrase here" })).status, 201);
    const w = await b.post("/api/workspaces", { name: `${name}'s` });
    const [u] = await h.db.select().from(users).where(eq(users.email, email));
    return { id: u!.id, ws: w.json.workspace.id as string };
  };
  const empty = await signup("Empty Person", "empty@example.test");
  const busy = await signup("Busy Person", "busy@example.test");
  await h.db.insert(agents).values({ workspaceId: busy.ws, ownerId: busy.id, name: "Helper", initials: "H", client: "rest", auth: "token" });
  const run = (ms: number) => runRetention(h.db, new Date(h.clock.now().getTime() + ms), { unverifiedAccounts: true });
  assert.equal((await run(UNVERIFIED_KEEP_MS - DAY)).unverifiedAccounts, 0, "not before 30 days");
  assert.equal((await run(UNVERIFIED_KEEP_MS + DAY)).unverifiedAccounts, 1);
  const left = (await h.db.select({ e: users.email }).from(users)).map((u) => u.e).sort();
  assert.deepEqual(left, ["ana@example.test", "busy@example.test"], "the verified owner and the account with an agent stay");
  assert.equal((await h.db.select().from(boards).where(eq(boards.workspaceId, empty.ws))).length, 0, "its empty workspace went with it");
  // off where no verification email can be sent
  assert.equal((await runRetention(h.db, new Date(h.clock.now().getTime() + 90 * DAY), { unverifiedAccounts: false })).unverifiedAccounts, 0);
  await h.close();
});

test("the client address: a trusted CDN header only when configured", () => {
  const env = (o: Record<string, string>) => readEnv({ APP_URL: "http://x.test", ...o });
  const fakeC = (headers: Record<string, string>, e: ReturnType<typeof readEnv>) => ({ req: { header: (n: string) => headers[n.toLowerCase()] }, get: () => ({ env: e }) }) as never;
  const h = { "x-forwarded-for": "6.6.6.6, 198.51.100.7", "cf-connecting-ip": "203.0.113.50" };
  assert.equal(ip(fakeC(h, env({}))), "198.51.100.7", "not configured: the header is ignored");
  const cf = env({ TRUSTED_CLIENT_IP_HEADER: "CF-Connecting-IP" });
  assert.equal(cf.clientIpHeader, "cf-connecting-ip");
  assert.equal(ip(fakeC(h, cf)), "203.0.113.50");
  assert.equal(ip(fakeC({ ...h, "cf-connecting-ip": "2001:db8::1" }, cf)), "2001:db8::1");
  assert.equal(ip(fakeC({ "x-forwarded-for": "198.51.100.7" }, cf)), "198.51.100.7", "missing: falls back to X-Forwarded-For");
  assert.equal(ip(fakeC({ ...h, "cf-connecting-ip": "<script>" }, cf)), "198.51.100.7", "not an address: ignored");
  assert.equal(env({ TRUSTED_CLIENT_IP_HEADER: "bad header!" }).clientIpHeader, "");
});
