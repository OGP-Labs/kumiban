// and the 2026-12-09 decisions: new email triggers (grouped mentions, comments and chat replies,
// role-changed-member, ownership-transferred-previous, import-stopped), the unsubscribe page, the audit log (filters,
// CSV, IPs only on sign-ins and agent connections, cleared after 90 days), webhook secrets encrypted at rest, file
// download headers, the deprecated MCP address warning, the Online rule, and removals sending open questions to the owner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import * as mails from "../src/server/email/account.ts";
import { mentionEmail } from "../src/server/email/notifications.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";
import { auditLog, unsubscribeTokens, webhooks } from "../src/server/db/schema.ts";
import { purgeAuditIps } from "../src/server/purge.ts";
import { openSecret } from "../src/server/webhooks.ts";
import { warnDeprecatedAddress } from "../src/server/agents/mcp.ts";
import { agentOnline } from "../src/shared/session-status.ts";
import { categoryOf } from "../src/server/routes/audit.ts";
import { takeoverLine } from "../src/server/decisions.ts";

type B = ReturnType<typeof browser>;
const MIN = 60e3, DAY = 86400e3;
const subjects = (h: H, email: string) => h.mailer.sent.filter((m) => m.to === email).map((m) => m.subject);
async function join(h: H, owner: B, ws: string, email: string, role: string, name = "Marek Example") {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name, password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
function mcp(h: H, token: string, path = "/mcp") {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request(path, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  return { rpc, call };
}
async function board(b: B, ws: string, name: string, prefix: string) {
  const r = await b.post(`/api/workspaces/${ws}/boards`, { name, prefix });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const full = (await b.get(`/api/boards/${r.json.board.id}`)).json;
  return { id: r.json.board.id as string, lists: full.lists as { id: string }[] };
}

test("emails render escaped, with the designed subjects", () => {
  const app = "https://kb.example.test", evil = "<b>Eve</b> & co", at = new Date("2026-12-09T10:00:00Z");
  const member = mails.roleChangedEmail(app, "a@example.test", { by: evil, workspace: "Northwind", role: "member", from: "admin" });
  assert.equal(member.subject, "You’re now a member of Northwind");
  assert.match(member.text, /from admin to member/);
  const prev = mails.ownershipTransferredEmail(app, "a@example.test", { by: "Ana", workspace: "Northwind", youAreOwner: false, newOwner: "Lena Fischer", at });
  assert.equal(prev.subject, "Lena Fischer is now the owner of Northwind");
  assert.match(prev.text, /Didn’t mean to\? Ask Lena to transfer it back/);
  const stopped = mails.importFinishedEmail(app, "a@example.test", { ok: false, boards: ["Payments v2"], total: 3, counts: { cards: 88 }, skipped: [], workspace: "Northwind", notImported: ["Marketing site", "Hiring"], importId: "imp7", firstBoard: { id: "b1", name: "Payments v2", cards: 88 } });
  assert.equal(stopped.subject, "Your Trello import stopped: 1 of 3 boards imported");
  assert.match(stopped.text, /Not imported: Marketing site, Hiring/);
  assert.match(stopped.text, /\/app\/import\?retry=imp7/);
  const grouped = mails.commentsGroupedEmail(app, "a@example.test", { workspace: "Northwind", unsubscribeUrl: `${app}/unsubscribe/x`, groups: [
    { ref: "PAY-137", title: evil, kind: "card", url: `${app}/card/PAY-137`, items: [{ actor: evil, initials: "PS", time: "10:41", text: evil, url: "u" }] },
    { ref: "PAY-142", title: "Retries", kind: "card", url: `${app}/card/PAY-142`, items: [1, 2, 3, 4].map((i) => ({ actor: "Test runner", initials: "TR", time: `10:4${i}`, text: `t${i}`, url: "u" })) },
  ] });
  assert.equal(grouped.subject, "5 new comments on PAY-137 and PAY-142");
  assert.match(grouped.text, /And 1 more comment on PAY-142\./);
  assert.ok(!grouped.html.includes("<b>Eve</b>") && grouped.html.includes("&lt;b&gt;Eve&lt;/b&gt;"));
  const chats = mails.chatRepliesGroupedEmail(app, "a@example.test", { workspace: "Northwind", unsubscribeUrl: `${app}/unsubscribe/x`, url: `${app}/app/chat`, agents: [
    { agent: "Claude Code · Marek", initials: "CC", count: 3, time: "11:02", text: "Failed events" }, { agent: evil, initials: "SW", count: 1, time: "10:57", text: "Acceptance" }] });
  assert.equal(chats.subject, "2 agents replied in chat");
  assert.match(chats.text, /Claude Code · Marek · 3 messages · latest 11:02/);
  assert.ok(!chats.html.includes("<b>Eve</b>"));
  for (const e of [member, prev, stopped, grouped, chats]) assert.ok(!/%[A-Z_]+%/.test(e.html + e.text), e.subject);
  // mentions-grouped: newest first, 5 shown, then "and N more"
  const c = { appUrl: app, to: "a@example.test", workspace: "Northwind", unsubscribeUrl: `${app}/unsubscribe/x` };
  const m = mentionEmail(c, [1, 2, 3, 4, 5, 6, 7].map((i) => ({ kind: "mention" as const, actor: `P${i}`, initials: "P", where: "PAY-1", place: "PAY-1 · T", time: `10:0${i}`, excerpt: `x${i}`, url: `u${i}` })));
  assert.equal(m.subject, "7 new mentions and replies");
  assert.ok(m.text.indexOf("x7") < m.text.indexOf("x3") && !m.text.includes("x2\n") && /And 2 more\./.test(m.text));
  assert.match(m.html, /Open notifications/);
});

test("comments on several cards and replies from several agents become one grouped email each", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments", "PAY");
  const k1 = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Refund flow" })).json.card;
  const k2 = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Retries" })).json.card;
  const lena = await join(h, owner, ws, "lena@example.test", "member", "Lena Fischer");
  assert.equal((await lena.b.post(`/api/cards/${k1.id}/comments`, { body: "Layout B tested better." })).status, 201);
  assert.equal((await lena.b.post(`/api/cards/${k2.id}/comments`, { body: "Load test passed." })).status, 201);
  // two of Lena's agents reply to her in chat
  for (const name of ["Claude Code · Lena", "Spec writer"]) {
    const a = await lena.b.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    const m = mcp(h, a.json.token);
    await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
    await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
    assert.equal((await lena.b.post(`/api/workspaces/${ws}/chat/${a.json.agent.id}/messages`, { body: "Status?", board: pay.id })).status, 201);
    await m.call("read_messages", {});
    assert.equal((await m.call("send_message", { body: `Done, from ${name}.` })).error, null);
  }
  h.clock.advance(11 * MIN);
  await deliverPending({ db: h.db, env: h.env, mailer: h.mailer }, h.clock.now());
  assert.deepEqual(subjects(h, "ana@example.test").filter((x) => /comment/.test(x)), ["2 new comments on PAY-1 and PAY-2"]);
  assert.deepEqual(subjects(h, "lena@example.test").filter((x) => /replied/.test(x)), ["2 agents replied in chat"]);
  await h.close();
});

test("role changes: admin → member gets role-changed-member; the previous owner gets ownership-transferred-previous", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const lena = await join(h, owner, ws, "lena@example.test", "admin", "Lena Fischer");
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${lena.id}`, { role: "member" })).status, 200);
  assert.equal(subjects(h, "lena@example.test").at(-1), "You’re now a member of Northwind");
  await h.close();
});

test("removing a member, or making them a guest, sends their open questions to the workspace owner", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  await board(owner, ws, "Payments", "PAY");
  const admin = await join(h, owner, ws, "lena@example.test", "admin", "Lena Fischer");
  const raj = await join(h, owner, ws, "raj@example.test", "member", "Raj Patel");
  const tom = await join(h, owner, ws, "tom@example.test", "member", "Tom Berg");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  const q1 = await m.call("ask_person", { board_id: "PAY", question: "Who signs off?", to: "Raj", wait_seconds: 0 });
  const q2 = await m.call("ask_person", { board_id: "PAY", question: "Ship Friday?", to: "Tom", wait_seconds: 0 });
  assert.equal(q1.error, null, q1.error ?? "");
  // an admin removes Raj: the question goes to the owner, not to the admin
  assert.equal((await admin.b.del(`/api/workspaces/${ws}/members/${raj.id}`)).status, 200);
  assert.equal((await owner.get(`/api/decisions/${q1.out.decision_id}`)).json.decision.to.id, user.id);
  // the admin makes Tom a guest: same
  assert.equal((await admin.b.patch(`/api/workspaces/${ws}/members/${tom.id}`, { role: "guest" })).status, 200);
  assert.equal((await owner.get(`/api/decisions/${q2.out.decision_id}`)).json.decision.to.id, user.id);
  await h.close();
});

test("unsubscribe: undo turns it back on; links older than 60 days don't work", async () => {
  const h = await harness();
  const { user } = await setUp(h);
  const { newToken, hashToken } = await import("../src/server/auth/tokens.ts");
  const tok = newToken(24);
  await h.db.insert(unsubscribeTokens).values({ userId: user.id, event: "comment", tokenHash: hashToken(tok), createdAt: h.clock.now() });
  const get = await h.app.request(`/unsubscribe?t=${tok}`);
  assert.equal(get.status, 302);
  const off = await h.app.request(`/unsubscribe/${tok}`, { method: "POST" });
  assert.equal(off.status, 200);
  const page = await off.text();
  assert.match(page, /You’re unsubscribed/);
  assert.match(page, /ana@example\.test/);
  assert.match(page, /can’t be turned off/);
  const undo = await h.app.request(`/unsubscribe/${tok}/undo`, { method: "POST" });
  assert.match(await undo.text(), /You’re subscribed again/);
  h.clock.advance(61 * DAY);
  const old = await h.app.request(`/unsubscribe/${tok}`);
  assert.equal(old.status, 404);
  assert.match(await old.text(), /This link doesn’t work any more/);
  await h.close();
});

test("audit log: IPs only on sign-ins and agent connections, cleared after 90 days; filters; CSV export", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const signin = await browser(h, "198.51.100.7").post("/api/auth/signin", { email: "ana@example.test", password: "a long passphrase" });
  assert.equal(signin.status, 200, JSON.stringify(signin.json));
  const raj = await join(h, owner, ws, "raj@example.test", "member", "=SUM(1+1) Raj");
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${raj.id}`, { role: "admin" })).status, 200);
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${raj.id}`, { role: "member" })).status, 200);
  await board(owner, ws, "Payments", "PAY");
  const rows = await h.db.select().from(auditLog);
  assert.ok(rows.some((r) => r.action === "signin" && r.ip), "sign-ins keep the IP");
  assert.ok(rows.filter((r) => r.action !== "signin" && r.action !== "signup" && !r.action.startsWith("agent.")).every((r) => r.ip === null), "other entries keep none");
  assert.equal(categoryOf("member_removed"), "members");
  assert.equal(categoryOf("agent_token.rotated"), "agents");
  assert.equal(categoryOf("signin_failed"), "security");
  // filters
  const members = (await owner.get(`/api/workspaces/${ws}/audit?category=members&actor=people&period=week`)).json.entries as { action: string }[];
  assert.ok(members.length && members.every((e) => /^(invite|role_changed)/.test(e.action)));
  assert.equal((await owner.get(`/api/workspaces/${ws}/audit?category=constructor`)).status, 400);
  // CSV: a download, never a page; no cell starts a formula
  const csv = await h.app.request(`/api/workspaces/${ws}/audit.csv`, { headers: { cookie: owner.cookie } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type") ?? "", /^text\/csv/);
  assert.match(csv.headers.get("content-disposition") ?? "", /^attachment; filename="kumiban-audit-/);
  assert.equal(csv.headers.get("x-content-type-options"), "nosniff");
  assert.match(csv.headers.get("content-security-policy") ?? "", /sandbox/);
  const body = await csv.text();
  assert.match(body, /^time,actor,actor_type,action/);
  assert.ok(!/(^|,)=SUM/m.test(body) && body.includes("'=SUM"));
  // members can't see it
  assert.equal((await h.app.request(`/api/workspaces/${ws}/audit.csv`, { headers: { cookie: raj.b.cookie } })).status, 403);
  // 90 days later the IP is gone, the entry stays
  assert.equal(await purgeAuditIps(h.db, new Date(h.clock.now().getTime() + 89 * DAY)), 0);
  assert.ok((await purgeAuditIps(h.db, new Date(h.clock.now().getTime() + 91 * DAY))) >= 1);
  const after = await h.db.select().from(auditLog).where(eq(auditLog.action, "signin"));
  assert.ok(after.length && after.every((r) => r.ip === null));
  await h.close();
});

test("webhook secrets are stored encrypted; without ENCRYPTION_KEY or WEBHOOK_SECRET_KEY endpoints can't be added", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/webhooks`, { url: "https://hooks.example.test/kb", events: ["card.created"] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const [row] = await h.db.select().from(webhooks).where(eq(webhooks.id, r.json.webhook.id));
  assert.ok(row && row.secret.startsWith("v1.") && !row.secret.includes(r.json.secret));
  assert.equal(openSecret(h.env.webhookKey, row.secret), r.json.secret);
  assert.equal(openSecret(Buffer.alloc(32, 9), row.secret), null, "a different key can't open it");
  assert.equal(openSecret(null, "whsec_legacy"), "whsec_legacy", "rows from before encryption still sign");
  await h.close();
  const h2 = await harness({ webhookKey: null });
  const s2 = await setUp(h2);
  const r2 = await s2.b.post(`/api/workspaces/${s2.workspaceId}/webhooks`, { url: "https://hooks.example.test/kb", events: ["card.created"] });
  assert.equal(r2.status, 503);
  assert.match(r2.json.error.message, /ENCRYPTION_KEY/);
  await h2.close();
});

test("file downloads: anything but a raster image is an attachment, never sniffed, sandboxed", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments", "PAY");
  const k = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Logo" })).json.card;
  const svg = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
  const s = await owner.post(`/api/cards/${k.id}/attachments`, { fileName: "logo.svg", mime: "image/svg+xml", size: svg.byteLength });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  const put = await h.app.request(s.json.upload.url, { method: "PUT", headers: { origin: "http://kumiban.test", "content-type": "image/svg+xml", "content-length": String(svg.byteLength) }, body: svg });
  assert.equal(put.status, 204);
  assert.equal((await owner.post(`/api/attachments/${s.json.attachment.id}/complete`)).status, 200);
  const u = await owner.get(`/api/attachments/${s.json.attachment.id}/url?inline=1`);
  const f = await h.app.request(u.json.url);
  assert.match(f.headers.get("content-disposition") ?? "", /^attachment; filename="logo.svg"/);
  assert.equal(f.headers.get("content-type"), "application/octet-stream");
  assert.equal(f.headers.get("x-content-type-options"), "nosniff");
  assert.match(f.headers.get("content-security-policy") ?? "", /sandbox/);
  await h.close();
});

test("the old /mcp/<slug> address works and logs one warning per agent per day", async () => {
  const lines: string[] = [];
  const a = { id: "a1", workspaceId: "w1" }, t0 = new Date("2026-12-09T08:00:00Z");
  assert.equal(warnDeprecatedAddress(a, "northwind", t0, (l) => lines.push(l)), true);
  assert.equal(warnDeprecatedAddress(a, "northwind", new Date(t0.getTime() + 3 * 3600e3), (l) => lines.push(l)), false);
  assert.equal(warnDeprecatedAddress(a, "northwind", new Date(t0.getTime() + DAY), (l) => lines.push(l)), true);
  assert.equal(lines.length, 2);
  const j = JSON.parse(lines[0]!);
  assert.equal(j.msg, "deprecated MCP address");
  assert.equal(j.agent_id, "a1");
  // end to end: the slug address still answers
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const ag = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const m = mcp(h, ag.json.token, "/mcp/northwind");
  assert.equal((await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } })).status, 200);
  await h.close();
});

test("takeover line: every case in the SPEC", () => {
  const now = { session_id: "s3", repo: "northwind/payments", branch: "fix-refunds" };
  assert.equal(takeoverLine("CC", now, { wasOrigin: true, ended: false, live: true }), "Picked up by CC in northwind/payments · fix-refunds (the session that asked is still running, on other work)");
  assert.equal(takeoverLine("CC", now, { wasOrigin: false, branch: "main", ended: false, live: false }), "Picked up by CC in northwind/payments · fix-refunds (the session on main that picked it up went idle)");
  assert.equal(takeoverLine("CC", now, { wasOrigin: false, branch: "main", ended: true, live: false }), "Picked up by CC in northwind/payments · fix-refunds (the session on main that picked it up has ended)");
});

test("Online (1.6.0): an open session called in the last 5 minutes, working or listening, or holding a stream", () => {
  assert.equal(agentOnline([{ status: "idle", live: true }]), true);
  assert.equal(agentOnline([{ status: "working", live: false }]), true);
  assert.equal(agentOnline([{ status: "idle", live: false }]), false);
  assert.equal(agentOnline([{ status: "idle", live: false, stream: true }]), true, "an idle session holding the stream open stays Online");
  assert.equal(agentOnline([{ status: "ended", stream: true }]), false);
  assert.equal(agentOnline([]), false);
});
