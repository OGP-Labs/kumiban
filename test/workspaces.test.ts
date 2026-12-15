// SPDX-License-Identifier: FSL-1.1-MIT
// Workspaces, members, roles and invitations end to end (SPEC §3.1 rules, §7 Onboarding and Invite, §14 acceptance).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { boards, labels, lists } from "../src/server/db/schema.ts";
import { eq } from "drizzle-orm";
import type { Email } from "../src/server/email/index.ts";
import { ownershipTransferredEmail, roleChangedEmail } from "../src/server/email/account.ts";

async function invite(h: H, by: ReturnType<typeof browser>, ws: string, email: string, role = "member", extra: Record<string, unknown> = {}) {
  const r = await by.post(`/api/workspaces/${ws}/invitations`, { email, role, ...extra });
  if (r.status !== 201) return { r, join: null };
  const token = linkToken(h, email.toLowerCase(), "invite");
  return { r, token, join: async (name = email.split("@")[0]) => { const b = browser(h); const j = await b.post(`/api/invitations/${token}/accept`, { name, password: "a long passphrase" }); return { b, j }; } };
}

test("onboarding step 1: a workspace with the starter Product board (lists and labels), the role saved as title", async () => {
  const h = await harness();
  await setUp(h);
  const b = browser(h);
  await b.post("/api/auth/signup", { name: "Marek Novak", email: "marek@example.test", password: "a long passphrase" });
  const r = await b.post("/api/workspaces", { name: "Acme", title: "Developer", decisionsOnly: true });
  assert.equal(r.status, 201);
  const id = r.json.workspace.id;
  const me = (await b.get("/api/me")).json.workspaces.find((w: { id: string }) => w.id === id);
  assert.deepEqual([me.role, me.title, me.decisionsOnly], ["owner", "Developer", true]);
  const [board] = await h.db.select().from(boards).where(eq(boards.workspaceId, id));
  assert.deepEqual([board?.name, board?.prefix, board?.visibility], ["Product", "PRD", "workspace"]);
  const ls = await h.db.select().from(lists).where(eq(lists.boardId, board!.id));
  assert.deepEqual(ls.sort((a, b) => a.position < b.position ? -1 : 1).map((l) => l.name), ["Ideas", "Design", "Ready to build", "In progress", "Done"]);
  assert.deepEqual((await h.db.select().from(labels).where(eq(labels.boardId, board!.id))).map((l) => l.name).sort(), ["Bug", "Design", "Feature", "Spec"]);
  assert.equal((await b.post("/api/workspaces", { name: "X", title: "Astronaut" })).status, 400, "the role is one of the four");
  await h.close();
});

test("invite: once, 7 days, joins with the invited role; email fixed to the invited address and counts as verified", async () => {
  const h = await harness({ allowSignup: false });
  const { b: owner, workspaceId: ws } = await setUp(h);
  const inv = await invite(h, owner, ws, "Priya@Example.test", "member");
  assert.equal(inv.r.json.invitation.email, "priya@example.test");
  const mail = h.mailer.last("priya@example.test")!;
  assert.equal(mail.subject, "Ana Ruiz invited you to Northwind on Kumiban");
  assert.match(mail.text, /as a member\./);
  const page = (await browser(h).get(`/api/invitations/${inv.token}`)).json;
  assert.deepEqual([page.state, page.email, page.workspace.name, page.invitedBy.name, page.account], ["ok", "priya@example.test", "Northwind", "Ana Ruiz", false]);
  const { b: priya, j } = await inv.join!("Priya Shah");
  assert.equal(j.status, 200, JSON.stringify(j.json));
  assert.equal(j.json.user.verified, true);
  const me = (await priya.get("/api/me")).json;
  assert.deepEqual(me.workspaces.map((w: { role: string }) => w.role), ["member"]);
  const again = await browser(h).post(`/api/invitations/${inv.token}/accept`, { name: "P", password: "a long passphrase" });
  assert.deepEqual([again.status, again.json.error.code], [410, "invite_used"]);
  // 7 days
  const late = await invite(h, owner, ws, "late@example.test");
  h.clock.advance(7 * 24 * 3600e3 + 1);
  const x = await browser(h).post(`/api/invitations/${late.token}/accept`, { name: "L", password: "a long passphrase" });
  assert.deepEqual([x.status, x.json.error.code, x.json.error.invitedBy], [410, "invite_expired", "Ana Ruiz"]);
  assert.equal((await browser(h).get(`/api/invitations/${late.token}`)).json.state, "expired");
  await h.close();
});

test("invite for someone with an account: sign in first, then the same link joins; a different account can't use it", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const marek = browser(h);
  await marek.post("/api/auth/signup", { name: "Marek", email: "marek@example.test", password: "a long passphrase" });
  const inv = await invite(h, owner, ws, "marek@example.test", "admin");
  const anon = await browser(h).post(`/api/invitations/${inv.token}/accept`, { name: "x", password: "a long passphrase" });
  assert.equal(anon.json.error.code, "sign_in_required");
  const eve = browser(h);
  await eve.post("/api/auth/signup", { name: "Eve", email: "eve@example.test", password: "a long passphrase" });
  assert.equal((await eve.post(`/api/invitations/${inv.token}/accept`)).json.error.code, "wrong_account");
  const ok = await marek.post(`/api/invitations/${inv.token}/accept`);
  assert.equal(ok.status, 200);
  assert.equal((await marek.get("/api/me")).json.workspaces[0].role, "admin");
  await h.close();
});

test("roles: who may invite, change roles, remove; exactly one owner; guests need a board", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const admin = (await (await invite(h, owner, ws, "adm@example.test", "admin")).join!()).b;
  const member = (await (await invite(h, owner, ws, "mem@example.test", "member")).join!()).b;
  const ids = Object.fromEntries((await owner.get(`/api/workspaces/${ws}/members`)).json.members.map((m: { email: string; id: string }) => [m.email.split("@")[0], m.id]));

  assert.equal((await admin.post(`/api/workspaces/${ws}/invitations`, { email: "a2@example.test", role: "admin" })).status, 403, "only the owner makes admins");
  assert.equal((await member.post(`/api/workspaces/${ws}/invitations`, { email: "m2@example.test", role: "member" })).status, 403);
  assert.equal((await admin.post(`/api/workspaces/${ws}/invitations`, { email: "g@example.test", role: "guest" })).json.error.code, "board_required");
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email: "mem@example.test" })).json.error.code, "already_member");

  assert.equal((await admin.patch(`/api/workspaces/${ws}/members/${ids.mem}`, { role: "guest" })).status, 200, "admins change members");
  assert.equal((await admin.patch(`/api/workspaces/${ws}/members/${ids.mem}`, { role: "admin" })).status, 403, "but not to admin");
  assert.equal((await admin.patch(`/api/workspaces/${ws}/members/${ids.ana}`, { role: "member" })).status, 403, "nor the owner");
  assert.equal((await admin.del(`/api/workspaces/${ws}/members/${ids.ana}`)).status, 403, "the owner can't be removed");
  assert.equal((await owner.del(`/api/workspaces/${ws}/members/${ids.ana}`)).json.error.message, "Transfer ownership before you leave.");

  assert.equal((await admin.post(`/api/workspaces/${ws}/transfer`, { userId: ids.adm })).status, 403);
  assert.equal((await owner.post(`/api/workspaces/${ws}/transfer`, { userId: ids.mem })).json.error.code, "guest_owner");
  assert.equal((await owner.post(`/api/workspaces/${ws}/transfer`, { userId: ids.adm })).status, 200);
  const roles = Object.fromEntries((await owner.get(`/api/workspaces/${ws}/members`)).json.members.map((m: { email: string; role: string }) => [m.email.split("@")[0], m.role]));
  assert.deepEqual(roles, { ana: "admin", adm: "owner", mem: "guest" }, "the old owner becomes an admin");
  assert.equal((await owner.del(`/api/workspaces/${ws}`, { confirm: "Northwind" })).status, 403, "only the owner deletes");
  assert.equal((await owner.post("/api/workspaces", { name: "Side" })).status, 201); // not your last workspace (SPEC §7)
  assert.equal((await owner.del(`/api/workspaces/${ws}/members/${ids.ana}`)).status, 200, "and can now leave");
  assert.equal((await owner.get(`/api/workspaces/${ws}`)).status, 404, "gone means not found, not forbidden");
  assert.equal((await admin.del(`/api/workspaces/${ws}`, { confirm: "wrong" })).json.error.code, "confirm_mismatch");
  assert.equal((await admin.del(`/api/workspaces/${ws}`, { confirm: "Northwind" })).status, 200);
  assert.equal((await member.get(`/api/me`)).json.workspaces.length, 0);
  await h.close();
});

test("a guest invite shares one board; guests don't see other members' emails or pending invites", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const [board] = await h.db.select().from(boards).where(eq(boards.workspaceId, ws));
  const g = await invite(h, owner, ws, "guest@example.test", "guest", { boardId: board!.id });
  const { b: guest } = await g.join!();
  await invite(h, owner, ws, "pending@example.test");
  const view = (await guest.get(`/api/workspaces/${ws}/members`)).json;
  assert.deepEqual(view.invitations, []);
  assert.ok(view.members.every((m: { email?: string; role: string }) => m.role === "guest" ? !!m.email : m.email === undefined));
  assert.equal((await owner.get(`/api/workspaces/${ws}/members`)).json.invitations.length, 1);
  assert.equal((await guest.post(`/api/workspaces`, { name: "Mine" })).status, 201, "guests can still make their own workspace");
  await h.close();
});

test("someone outside a workspace gets 404 for everything in it", async () => {
  const h = await harness();
  const { workspaceId: ws } = await setUp(h);
  const out = browser(h);
  await out.post("/api/auth/signup", { name: "Out", email: "out@example.test", password: "a long passphrase" });
  for (const r of [await out.get(`/api/workspaces/${ws}`), await out.get(`/api/workspaces/${ws}/members`), await out.post(`/api/workspaces/${ws}/invitations`, { email: "x@example.test" }), await out.get(`/api/workspaces/not-a-uuid`)])
    assert.equal(r.status, 404);
  assert.equal((await browser(h).get(`/api/workspaces/${ws}`)).status, 401);
  await h.close();
});

test("Settings › Account job title: you set your own title in a workspace; only owners and admins set someone else's", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const inv = await invite(h, owner, ws, "mo@example.test");
  const { b: member, j } = await inv.join!();
  const mid = j.json.user.id as string;
  const titleOf = async (b: ReturnType<typeof browser>) => (await b.get("/api/me")).json.workspaces.find((w: { id: string }) => w.id === ws).title;
  assert.equal((await member.patch(`/api/workspaces/${ws}/members/${mid}`, { title: "Designer" })).status, 200);
  assert.equal(await titleOf(member), "Designer");
  assert.equal((await member.patch(`/api/workspaces/${ws}/members/${mid}`, { title: null })).status, 200);
  assert.equal(await titleOf(member), null);
  assert.equal((await member.patch(`/api/workspaces/${ws}/members/${mid}`, { title: "x".repeat(61) })).status, 400);
  assert.equal((await member.patch(`/api/workspaces/${ws}/members/${user.id}`, { title: "Intern" })).status, 403);
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${mid}`, { title: "Developer" })).status, 200);
  assert.equal(await titleOf(member), "Developer");
  await h.close();
});

test("invite with email down: the invite stands and the inviter is told; Resend says so too, then works", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const real = h.mailer.send.bind(h.mailer);
  let down = true;
  h.mailer.send = async (m: Email) => { if (down) throw new Error("smtp unavailable"); return real(m); };
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email: "priya@example.test", role: "member" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.emailSent, false);
  const pending = (await owner.get(`/api/workspaces/${ws}/members`)).json.invitations;
  assert.deepEqual(pending.map((i: { email: string }) => i.email), ["priya@example.test"], "the invite was created");
  const again = await owner.post(`/api/workspaces/${ws}/invitations/${r.json.invitation.id}/resend`);
  assert.deepEqual([again.status, again.json.error.code], [503, "email_failed"]);
  down = false;
  h.clock.advance(31e3);
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations/${r.json.invitation.id}/resend`)).status, 200);
  const j = await browser(h).post(`/api/invitations/${linkToken(h, "priya@example.test", "invite")}/accept`, { name: "Priya", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  const ok = await owner.post(`/api/workspaces/${ws}/invitations`, { email: "raj@example.test", role: "member" });
  assert.equal(ok.json.emailSent, true);
  await h.close();
});

test("invite email: \"as an admin\", and the role is bold markup, not escaped tags", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email: "lena@example.test", role: "admin" })).status, 201);
  const m = h.mailer.last("lena@example.test")!;
  assert.match(m.text, /as an admin\./);
  assert.doesNotMatch(m.text, /as a admin/);
  assert.match(m.html, /its agents as an <b [^>]*>admin<\/b>/);
  assert.doesNotMatch(m.html, /&lt;\/b&gt;|as a admin/);
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email: "tom@example.test", role: "member" })).status, 201);
  assert.match(h.mailer.last("tom@example.test")!.html, /its agents as a <b [^>]*>member<\/b>/);
  await h.close();
});

test("made a guest: one role-changed email that says the agents were removed (no second agent-removed email)", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const inv = await invite(h, owner, ws, "lena@example.test", "member");
  const { b: lena, j } = await inv.join!("Lena Fischer");
  assert.equal((await lena.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Lena", client: "claude_code" })).status, 201);
  const before = h.mailer.sent.length;
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${j.json.user.id}`, { role: "guest" })).status, 200);
  const got = h.mailer.sent.slice(before).filter((m) => m.to === "lena@example.test");
  assert.deepEqual(got.map((m) => m.subject), ["You’re now a guest in Northwind"]);
  assert.match(got[0]!.text, /your agent there was removed/);
  assert.doesNotMatch(got[0]!.text, /moved to/);
  await h.close();
});

test("role emails don't mention billing when billing is off, and do when it's on", () => {
  const app = "https://kb.example.test", at = new Date("2026-12-09T10:00:00Z");
  const admin = (billing: boolean) => roleChangedEmail(app, "a@example.test", { by: "Ana", workspace: "Northwind", role: "admin", billing }).text;
  const member = (billing: boolean) => roleChangedEmail(app, "a@example.test", { by: "Ana", workspace: "Northwind", role: "member", from: "admin", billing }).text;
  const prev = (billing: boolean) => ownershipTransferredEmail(app, "a@example.test", { by: "Ana", workspace: "Northwind", youAreOwner: false, newOwner: "Lena Fischer", at, billing }).text;
  for (const t of [admin(false), member(false), prev(false)]) assert.doesNotMatch(t, /billing|Pro plan/i);
  assert.match(admin(true), /You can see billing and change the plan\./);
  assert.match(member(true), /or see billing any more/);
  assert.match(member(false), /You can’t invite or remove people, or manage other people’s agents, any more\./);
  assert.match(prev(true), /The Pro plan and its billing email stay as they are\./);
  assert.match(prev(false), /You can still manage people and agents\./);
  // the guest variant says what happens: agents removed, open questions to the workspace owner
  const guest = roleChangedEmail(app, "a@example.test", { by: "Ana", workspace: "Northwind", role: "guest", agents: 2, handedOver: 3 }).text;
  assert.match(guest, /your 2 agents there were removed/);
  assert.match(guest, /The 3 open questions waiting on you there now go to the workspace owner\./);
  assert.doesNotMatch(roleChangedEmail(app, "a@example.test", { by: "Ana", workspace: "Northwind", role: "guest" }).text, /agent|moved/);
});
