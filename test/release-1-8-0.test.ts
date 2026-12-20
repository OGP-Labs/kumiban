// SPDX-License-Identifier: FSL-1.1-MIT
// 1.8.0: the endpoint-turned-off email from the webhook sweep, sessions the Kumiban
// plugin wakes, the grouped tool list against the server's tools, the plugin commands, the owner's boards with their
// colour, and the copy that changed. No network: webhook HTTP goes through FakeWebhooks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { webhookDeliveries, webhooks, workspaceMembers } from "../src/server/db/schema.ts";
import { DISABLE_AFTER_MS, FakeWebhooks, deliverWebhooks } from "../src/server/webhooks.ts";
import { TOOLS } from "../src/server/agents/core.ts";
import { TOOL_GROUPS, TOOL_N, pluginCode } from "../src/web/ui/lib/agent-tools.ts";
import { listenSub, restatus } from "../src/shared/session-status.ts";
import type { SessionClock, SessionStatus } from "../src/shared/session-status.ts";
import { undoCopy } from "../src/web/ui/lib/undo-copy.ts";
import { whoLine } from "../src/web/ui/lib/memory-view.ts";

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, agentId: a.json.agent.id as string };
}
async function join(h: H, owner: ReturnType<typeof browser>, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h);
  assert.equal((await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: "Marek Example", password: "a long passphrase" })).status, 200);
  return b;
}
// one pending delivery on the endpoint, its failing streak already 3 days old: the next failed attempt turns it off
async function failOnce(w: Awaited<ReturnType<typeof world>>, hid: string, event: string) {
  const now = w.h.clock.now();
  await w.h.db.update(webhooks).set({ failingSince: new Date(now.getTime() - DISABLE_AFTER_MS - 1000) }).where(eq(webhooks.id, hid));
  await w.h.db.insert(webhookDeliveries).values({ webhookId: hid, workspaceId: w.ws, event: event as "card.created", payload: {}, nextAt: now });
  const fake = new FakeWebhooks();
  fake.status = () => 502;
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, now, w.h.env.webhookKey, w.h.mailer);
}
const offMails = (h: H) => h.mailer.sent.filter((m) => /was turned off/.test(m.subject));

test("a workspace webhook turned off after 3 days emails whoever set it up, once", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "marek@example.test", "admin");
  const r = await admin.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/in", events: ["card.created"] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const hid = r.json.webhook.id as string;
  await failOnce(w, hid, "card.created");
  const [h] = await w.h.db.select().from(webhooks).where(eq(webhooks.id, hid));
  assert.equal(h!.active, false);
  const sent = offMails(w.h);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "marek@example.test", "the admin who set it up, not the owner");
  assert.match(sent[0]!.text, /Kumiban stopped sending to hooks\.example\.test/);
  assert.match(sent[0]!.text, /502 from hooks\.example\.test/);
  assert.match(sent[0]!.text, /\?settings=webhooks/);
  // already off: another sweep sends nothing more
  await deliverWebhooks(w.h.db, new FakeWebhooks(), w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey, w.h.mailer);
  assert.equal(offMails(w.h).length, 1);
});

test("the person who set it up is gone: the workspace owner gets it", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "marek@example.test", "admin");
  const r = await admin.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/in", events: ["card.created"] });
  const hid = r.json.webhook.id as string;
  const [creator] = await w.h.db.select({ id: webhooks.createdBy }).from(webhooks).where(eq(webhooks.id, hid));
  await w.h.db.delete(workspaceMembers).where(eq(workspaceMembers.userId, creator!.id!));
  await failOnce(w, hid, "card.created");
  const sent = offMails(w.h);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "ana@example.test");
});

test("an agent's callback URL turned off: the callback wording and a Manage agent link", async () => {
  const w = await world();
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/callback`, { url: "https://ci.example.com/kumiban" })).status, 201);
  const [cb] = await w.h.db.select().from(webhooks).where(eq(webhooks.agentId, w.agentId));
  await failOnce(w, cb!.id, "chat");
  const sent = offMails(w.h);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "ana@example.test");
  assert.match(sent[0]!.subject, /Claude Code · Ana’s callback URL was turned off/);
  assert.match(sent[0]!.text, /can still read its inbox with its token/);
  assert.match(sent[0]!.text, /\/w\/[^/\s]+\/agents\/[^\s?]+/);
});

test("no mailer (jobs without email): turning off still works, nothing is sent", async () => {
  const w = await world();
  const r = await w.owner.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/in", events: ["card.created"] });
  const hid = r.json.webhook.id as string;
  const now = w.h.clock.now();
  await w.h.db.update(webhooks).set({ failingSince: new Date(now.getTime() - DISABLE_AFTER_MS - 1000) }).where(eq(webhooks.id, hid));
  await w.h.db.insert(webhookDeliveries).values({ webhookId: hid, workspaceId: w.ws, event: "card.created", payload: {}, nextAt: now });
  const fake = new FakeWebhooks();
  fake.status = () => 500;
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, now, w.h.env.webhookKey);
  assert.equal((await w.h.db.select().from(webhooks).where(eq(webhooks.id, hid)))[0]!.active, false);
  assert.equal(offMails(w.h).length, 0);
});

test("Manage agent: the owner's boards carry their colour for the scope checklist", async () => {
  const w = await world();
  await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Payments", prefix: "PAY" });
  const r = await w.owner.get(`/api/agents/${w.agentId}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const b = (r.json.ownerBoards as { name: string; color: string }[]).find((x) => x.name === "Payments");
  assert.ok(b && typeof b.color === "string" && b.color.length > 0, JSON.stringify(r.json.ownerBoards));
});

test("sessions the Kumiban plugin wakes: woken while the stream is open, 'now · ' plus the push mark", () => {
  const now = Date.parse("2026-12-13T10:00:00Z"), t = (s: number) => new Date(now - s * 1000).toISOString();
  const row = (clock: SessionClock): { clock: SessionClock; status?: SessionStatus | null; woken?: boolean; checks?: boolean } => ({ clock });
  const push = restatus(row({ lastSeenAt: t(10), push: "channel", streamSeenAt: t(20) }), now);
  assert.equal(push.woken, true);
  assert.equal(push.status, "listening");
  assert.deepEqual(listenSub(push, { mode: "automatic", everyMinutes: 5 }, now), { text: "now · ", not: null, push: true });
  const gone = restatus(row({ lastSeenAt: t(10), push: "channel", streamSeenAt: t(600) }), now);
  assert.equal(gone.woken, false, "stream closed: not woken");
  const plain = restatus(row({ lastSeenAt: t(10), listenedAt: t(30) }), now);
  assert.equal(plain.woken, false);
  assert.match(listenSub(plain, { mode: "automatic", everyMinutes: 5 }, now).text, /checks every 5 min/);
  // the words and the bolt are the web's
  assert.match(src("web/ui/agents.tsx"), /<PushIcon \/>\{PUSH_LINE\}/); // 1.22.0: the shared words
  assert.match(src("shared/session-status.ts"), /PUSH_LINE = "Woken when something arrives"/); // 1.21.6: chatStatus, for the To row and a session chat
  assert.match(src("web/ui/chat.tsx"), /PUSH_LINE/);
});

test("the wizard's tool list is every tool the server has, once, grouped", () => {
  const listed = TOOL_GROUPS.flatMap(([, l]) => l.map(([n]) => n));
  assert.equal(new Set(listed).size, listed.length, "no tool twice");
  assert.equal(TOOL_N, listed.length);
  const server = TOOLS.map((t) => t.name);
  for (const n of listed) assert.ok(server.includes(n), `${n} is a server tool`);
  for (const n of server) assert.ok(listed.includes(n), `${n} is listed`);
  assert.deepEqual(TOOL_GROUPS.map(([g]) => g), ["Session", "Cards", "Comments", "Decisions", "Chat", "Memory", "Lists and labels · needs “Edit lists and labels”", "Other"]);
});

test("the plugin commands use the source repository; the REST snippet starts with GET /me", () => {
  assert.equal(pluginCode("https://github.com/example/kumiban/"), "/plugin marketplace add example/kumiban\n/plugin install kumiban@kumiban");
  const ui = src("web/ui/agents.tsx");
  assert.match(ui, /# Who am I \(checks the token\)/);
  assert.match(ui, /Optional · Real-time updates \(plugin\)\./);
  assert.match(ui, /Only some boards…/);
});

test("copy that changed: toasts, approved by, the list limit, (edited)", () => {
  assert.equal(undoCopy.fileRemoved("retry.diff"), "“retry.diff” removed");
  assert.equal(undoCopy.itemDeleted(), "Checklist item deleted");
  assert.equal(whoLine({ author: { type: "agent", id: "a", name: "Cursor" }, addedBy: { id: "u", name: "Lena Novak" } }), "proposed by Cursor, approved by Lena");
  assert.equal(whoLine({ author: { type: "agent", id: "a", name: "Cursor" }, addedBy: null }), "proposed by Cursor, approved");
  assert.match(src("web/ui/board-fields.tsx"), /Up to \{MAX_LISTS\} lists\. Add more on the board\./);
  assert.match(src("web/ui/card-detail.tsx"), /\(edited\)<\/span>/);
  // Members › invite a guest: grouped boards, the line under the select, the toast names the board
  const st = src("web/ui/settings.tsx");
  for (const s of ["Workspace boards", "Private boards", "Guests see only the boards they’re added to. Add more later from each board’s Share.", "A guest sees only the board you pick.", "`Invited ${email} to ${gb}.`"]) assert.ok(st.includes(s), s);
});
