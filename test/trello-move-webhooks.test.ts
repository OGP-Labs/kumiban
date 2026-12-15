// SPDX-License-Identifier: FSL-1.1-MIT
// Screens, second half (SPEC §11c): Trello import ("Already imported" on Connect Trello's board list, Invite by
// email for members Trello didn't share an email for, Stopped imports say how far they got), the Move to another board
// popover's targets, Settings › Webhooks (configured flag, last delivery, https only, Roll secret with a 24 h overlap,
// Send a test event, Resend) and pasted links to things the viewer can't see. No network: FakeWebhooks, FakeTrello.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { webhookDeliveries, webhooks } from "../src/server/db/schema.ts";
import { FakeWebhooks, deliverWebhooks, verifySignature } from "../src/server/webhooks.ts";
import { runImports } from "../src/server/imports/run.ts";
import { FakeTrello } from "../src/server/imports/trello.ts";

const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/trello-northwind.json", import.meta.url), "utf8"));
const BOARD = FIXTURE.id as string;
const LENA = "mem00000000000000000002"; // Trello didn't share her email
const deps = (h: H, trello?: FakeTrello) => ({ db: h.db, env: h.env, storage: h.storage, mailer: h.mailer, now: h.clock.now, trello: trello ?? null });
type B = ReturnType<typeof browser>;

async function join(h: H, owner: B, ws: string, email: string, role: string, ip: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h, ip);
  assert.equal((await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: "Marek Example", password: "a long passphrase" })).status, 200);
  return b;
}

test("import: Invite by email for a member without one; Connect Trello marks boards already imported; Stopped says how far", async () => {
  const fake = new FakeTrello();
  fake.boardsById.set(BOARD, FIXTURE);
  const h = await harness({ trelloApiKey: "a".repeat(32) }, undefined, undefined, fake);
  const { b, workspaceId: ws } = await setUp(h);
  const draft = (await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).json.import;
  const bad = await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD], people: { [LENA]: { kind: "invite", role: "member", email: "not an email" } } });
  assert.equal(bad.status, 400);
  const st = await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD], people: { [LENA]: { kind: "invite", role: "member", email: "Lena@Example.test" } } });
  assert.equal(st.status, 202, JSON.stringify(st.json));
  assert.ok(linkToken(h, "lena@example.test", "invite"), "invited at the email typed in");
  assert.equal(await runImports(deps(h, fake)), 1);

  const token = "t".repeat(64);
  const ls = await b.post(`/api/workspaces/${ws}/imports/trello/boards`, { token });
  assert.equal(ls.status, 200);
  const row = ls.json.boards.find((x: { id: string }) => x.id === BOARD);
  assert.equal(row.already.length, 1, "the Already imported chip");
  assert.equal(row.already[0].name, "Northwind Website");
  assert.ok(row.already[0].by, "who imported it (tooltip)");

  // a second import that stops: the list says "stopped at 0 of 1 board"
  const two = (await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).json.import;
  assert.equal((await b.post(`/api/imports/${two.id}/start`, { boardIds: [BOARD], copy: true })).status, 202);
  await runImports(deps(h), { afterCard: (n) => { if (n === 2) throw new Error("Trello stopped answering"); } });
  const list = (await b.get(`/api/workspaces/${ws}/imports`)).json.imports as { id: string; status: string; note: string | null }[];
  assert.equal(list.find((x) => x.id === two.id)?.note, "stopped at 0 of 1 board");
  assert.equal(list.find((x) => x.id === draft.id)?.note, null);
  await h.close();
});

test("move targets: boards the caller can see, first list, and the ref the card would get", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const mk = async (name: string, prefix: string, visibility = "workspace") => (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix, visibility })).json.board.id as string;
  const pay = await mk("Payments", "PAY"), onb = await mk("Onboarding", "ONB"), web = await mk("Website", "WEB"), sec = await mk("Secret", "SEC", "private");
  const listOf = async (id: string) => ((await owner.get(`/api/boards/${id}`)).json.lists as { id: string }[])[0]!.id;
  const k = (await owner.post(`/api/lists/${await listOf(pay)}/cards`, { title: "Pay the vendors" })).json.card;
  assert.equal(k.ref, "PAY-1");
  await owner.post(`/api/lists/${await listOf(web)}/cards`, { title: "Taken number" }); // WEB-1 exists
  const r = await owner.get(`/api/cards/${k.id}/move-targets`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const by = Object.fromEntries((r.json.boards as { id: string; ref: string; listId: string }[]).map((x) => [x.id, x]));
  assert.equal(by[pay], undefined, "not the card's own board");
  assert.equal(by[onb]!.ref, "ONB-1", "keeps its number where it is free");
  assert.equal(by[onb]!.listId, await listOf(onb));
  assert.equal(by[web]!.ref, "WEB-…", "taken: the next number");
  assert.ok(by[sec], "the owner sees the private board they made");

  const marek = await join(h, owner, ws, "marek@example.test", "member", "203.0.113.7");
  const m = await marek.get(`/api/cards/${k.id}/move-targets`);
  assert.equal(m.status, 200);
  assert.equal((m.json.boards as { id: string }[]).some((x) => x.id === sec), false, "never a board they can't see");
  const other = browser(h, "203.0.113.8");
  await other.post("/api/auth/signup", { name: "Zed Example", email: "zed@example.test", password: "a third long passphrase" });
  assert.ok([401, 404].includes((await other.get(`/api/cards/${k.id}/move-targets`)).status));
  await h.close();
});

async function hookWorld() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/webhooks`, { url: "https://hooks.example.test/in", events: ["card.created"] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { h, owner, ws, id: r.json.webhook.id as string, secret: r.json.secret as string };
}
const send = (h: H, fake: FakeWebhooks) => deliverWebhooks(h.db, fake, h.env.appUrl, h.clock.now(), h.env.webhookKey);

test("webhooks: https only, configured flag, last delivery, secret's last 4", async () => {
  const w = await hookWorld();
  const http = await w.owner.post(`/api/workspaces/${w.ws}/webhooks`, { url: "http://hooks.example.test/in", events: ["card.created"] });
  assert.equal(http.status, 400);
  assert.equal(http.json.error.message, "Use an https:// URL.");
  let g = (await w.owner.get(`/api/workspaces/${w.ws}/webhooks`)).json;
  assert.equal(g.configured, true);
  assert.equal(g.webhooks[0].last, null);
  assert.equal(g.webhooks[0].secretLast4, w.secret.slice(-4));
  assert.equal(JSON.stringify(g).includes(w.secret), false, "never the secret itself");
  const board = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const list = ((await w.owner.get(`/api/boards/${board}`)).json.lists as { id: string }[])[0]!.id;
  await w.owner.post(`/api/lists/${list}/cards`, { title: "Hello" });
  await send(w.h, new FakeWebhooks());
  g = (await w.owner.get(`/api/workspaces/${w.ws}/webhooks`)).json;
  assert.equal(g.webhooks[0].last.ok, true);
  const h2 = await harness({ webhookKey: null });
  const o2 = await setUp(h2);
  assert.equal((await o2.b.get(`/api/workspaces/${o2.workspaceId}/webhooks`)).json.configured, false);
  await h2.close();
  await w.h.close();
});

test("webhooks: Roll secret signs with both secrets for 24 hours, then only the new one", async () => {
  const w = await hookWorld();
  const rolled = await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/rotate`);
  assert.equal(rolled.status, 200);
  const fresh = rolled.json.secret as string;
  assert.notEqual(fresh, w.secret);
  const fake = new FakeWebhooks();
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/test`)).status, 202);
  await send(w.h, fake);
  const one = fake.sent.at(-1)!;
  const sig = one.headers["x-kumiban-signature"]!, t = Math.floor(w.h.clock.now().getTime() / 1000);
  assert.equal(sig.split(",").filter((p) => p.startsWith("v1=")).length, 2);
  assert.equal(verifySignature(fresh, sig, one.body, t), true);
  assert.equal(verifySignature(w.secret, sig, one.body, t), true, "the old secret still works");
  w.h.clock.advance(24 * 3600e3 + 1000);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/test`)).status, 202);
  await send(w.h, fake);
  const two = fake.sent.at(-1)!, t2 = Math.floor(w.h.clock.now().getTime() / 1000);
  assert.equal(verifySignature(fresh, two.headers["x-kumiban-signature"]!, two.body, t2), true);
  assert.equal(verifySignature(w.secret, two.headers["x-kumiban-signature"]!, two.body, t2), false, "the old one stopped after 24 h");
  await w.h.close();
});

test("webhooks: Send a test event reaches an endpoint that is off, once, without counting failures; Resend", async () => {
  const w = await hookWorld();
  await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${w.id}`, { active: false });
  const fake = new FakeWebhooks();
  fake.status = () => 502;
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/test`)).status, 202);
  await send(w.h, fake);
  assert.equal(fake.sent.length, 1);
  assert.equal(fake.sent[0]!.headers["x-kumiban-event"], "webhook.test");
  const [row] = await w.h.db.select().from(webhooks).where(eq(webhooks.id, w.id));
  assert.equal(row!.failures, 0, "a failed test doesn't count towards turning it off");
  const ds = (await w.owner.get(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries`)).json.deliveries as { id: string; status: string; responseStatus: number }[];
  assert.equal(ds[0]!.status, "failed", "tried once");
  assert.equal(ds[0]!.responseStatus, 502);
  // a test can be resent while off; a real event can't
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries/${ds[0]!.id}/resend`)).status, 202);
  fake.status = () => 200;
  await send(w.h, fake);
  assert.equal(fake.sent.length, 2);
  assert.equal(JSON.parse(fake.sent[1]!.body).event, "webhook.test");
  await w.h.db.insert(webhookDeliveries).values({ webhookId: w.id, workspaceId: w.ws, event: "card.created", payload: { event: "card.created" }, status: "failed", nextAt: w.h.clock.now() });
  const real = (await w.owner.get(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries`)).json.deliveries.find((d: { event: string }) => d.event === "card.created");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries/${real.id}/resend`)).status, 409);
  await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${w.id}`, { active: true });
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries/${real.id}/resend`)).status, 202);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries/${crypto.randomUUID()}/resend`)).status, 404);
  // an event from a board that has since gone private is never sent again
  const sec = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Later private", prefix: "LTP" })).json.board.id as string;
  await w.h.db.insert(webhookDeliveries).values({ webhookId: w.id, workspaceId: w.ws, event: "decision.created", payload: { event: "decision.created", data: { board: { id: sec } } }, status: "ok", nextAt: w.h.clock.now() });
  await w.owner.patch(`/api/boards/${sec}`, { visibility: "private" });
  const old = (await w.owner.get(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries`)).json.deliveries.find((d: { event: string }) => d.event === "decision.created");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries/${old.id}/resend`)).status, 409);

  // only the owner and admins; another workspace's endpoint is 404
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member", "203.0.113.7");
  assert.equal((await marek.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/test`)).status, 403);
  assert.equal((await marek.post(`/api/workspaces/${w.ws}/webhooks/${w.id}/deliveries/${real.id}/resend`)).status, 403);
  const elsewhere = (await w.owner.post("/api/workspaces", { name: "Elsewhere" })).json;
  const ws2 = (elsewhere.workspace?.id ?? elsewhere.id) as string;
  assert.equal((await w.owner.post(`/api/workspaces/${ws2}/webhooks/${w.id}/test`)).status, 404);
  await w.h.close();
});

test("pasted links the viewer can't see come back private, without a title", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const sec = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret plans", prefix: "SEC", visibility: "private" })).json.board.id as string;
  const open = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Open board", prefix: "OPN" })).json.board;
  const marek = await join(h, owner, ws, "marek@example.test", "member", "203.0.113.7");
  const slug = (await owner.get("/api/me")).json.workspaces?.find((x: { id: string; slug: string }) => x.id === ws)?.slug ?? "";
  void sec;
  const urls = [`${h.env.appUrl}/w/${slug}/b/SEC`, `${h.env.appUrl}/w/${slug}/b/OPN/open-board`, `${h.env.appUrl}/w/${slug}/card/OPN-999`, "https://example.test/x"];
  const r = await marek.post("/api/links", { urls });
  assert.equal(r.status, 200);
  const [s, o, gone, ext] = r.json.links;
  assert.deepEqual(s, { url: urls[0], item: null, private: true });
  assert.equal(JSON.stringify(r.json).includes("Secret plans"), false);
  assert.equal(o.item.label, "Open board");
  assert.equal(o.item.color, open.color);
  assert.equal(gone.private, true, "deleted or never there: the same locked chip");
  assert.equal(ext.private, undefined, "another site's link stays a link");
  await h.close();
});

test("webhooks: a finished delivery sends a 'webhooks' live hint for its workspace, so the settings list refreshes without a timer", async () => {
  const w = await hookWorld();
  const { hub } = await w.h.replica();
  const heard: { type: string; ws: string }[] = [];
  hub.subs.add((_id, e) => heard.push({ type: e.type, ws: e.ws }));
  const board = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const list = ((await w.owner.get(`/api/boards/${board}`)).json.lists as { id: string }[])[0]!.id;
  await w.owner.post(`/api/lists/${list}/cards`, { title: "Hello" });
  heard.length = 0;
  await send(w.h, new FakeWebhooks());
  for (let i = 0; i < 50 && !heard.some((e) => e.type === "webhooks"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(heard.filter((e) => e.type === "webhooks"), [{ type: "webhooks", ws: w.ws }]);
});
