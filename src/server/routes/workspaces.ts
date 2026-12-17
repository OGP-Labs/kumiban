// SPDX-License-Identifier: FSL-1.1-MIT
// Workspaces, members, roles and invitations (SPEC §3.1, §7 Onboarding and Invite, "System pages" › Invite).
import { jobEvent } from "../job-events.ts";
import { Hono } from "hono";
import { z } from "zod";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import type { AppEnv, C, Deps } from "../http.ts";
import { audit, body, colorFor, fail, ip, limit, normEmail, requireUser } from "../http.ts";
import { boardMembers, boards, cards, invitations, labels, lists, users, workspaceMembers, workspaceSlugAliases, workspaces, decisions } from "../db/schema.ts";
import type { Role } from "../db/schema.ts";
import { can, canSee } from "../access.ts";
import { hashToken, newToken } from "../auth/tokens.ts";
import { inviteEmail } from "../email/index.ts";
import { guestInviteEmail, inviteAcceptedEmail, inviteReminderEmail, ownershipTransferredEmail, roleChangedEmail, workspaceDeletedEmail } from "../email/account.ts";
import { inBackground, sendQuiet } from "../email/send.ts";
import { deleteWorkspaces, removeQueued } from "../storage-deletions.ts";
import { checkNewPassword, newUser, publicUser, signIn } from "./auth.ts";
import { removeOwnersAgents } from "../agents/mail.ts";
import { closeProposalsOf } from "../proposals.ts";
import { recordUndo, removeMember, undoRemoval } from "../removals.ts";
import { freeSlug, newWorkspaceSlug, resolveWorkspaceRef, slugOwner } from "../ws-slugs.ts";
import { WS_SLUG_LONG, WS_SLUG_MAX, wsSlugFrom, wsSlugProblem } from "../../shared/ws-slug.ts";
import { isUniqueViolation } from "../db/errors.ts";
import { planOf, queueSeatSync, readOnlyBoardIds } from "../billing.ts";
import { cancelOnDelete } from "./billing.ts";

// a short name in a request: trimmed and lowercased, then checked against the rules
export const slugField = z.string().trim().toLowerCase().max(64).superRefine((s, ctx) => { const p = wsSlugProblem(s); if (p) ctx.addIssue({ code: "custom", message: p }); });

const INVITE_MS = 7 * 24 * 3600e3;
const TITLES = ["Product manager", "Designer", "Developer", "Founder or lead"] as const;

// Onboarding step 1 creates a starter Product board (only defaults to rename or delete: no built-in workflow)
const STARTER = {
  board: { name: "Product", prefix: "PRD", color: "#3343B8" },
  lists: ["Ideas", "Design", "Ready to build", "In progress", "Done"],
  labels: [["Design", "#7C3AED"], ["Spec", "#0F766E"], ["Bug", "#BE123C"], ["Feature", "#3343B8"]] as const,
};

export async function createWorkspace(c: C, userId: string, v: { name: string; title: string | null; decisionsOnly: boolean; slug?: string | null; color?: string | undefined }) {
  const d = c.get("deps");
  // two workspaces made at once may pick the same free short name: the unique index stops the second, which tries again
  for (let i = 0; ; i++) {
    try { return await insertWorkspace(c, userId, v, await newWorkspaceSlug(d.db, v.name, i ? null : v.slug)); } catch (e) {
      if (!isUniqueViolation(e) || i >= 2) throw e;
    }
  }
}
async function insertWorkspace(c: C, userId: string, v: { name: string; title: string | null; decisionsOnly: boolean; color?: string | undefined }, slug: string) {
  const d = c.get("deps"), now = d.now();
  return d.db.transaction(async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: v.name, slug, color: v.color ?? colorFor(v.name + now.getTime()), createdBy: userId, decisionsOnly: v.decisionsOnly, createdAt: now, updatedAt: now }).returning();
    if (!ws) throw new Error("workspace insert returned nothing");
    await tx.insert(workspaceMembers).values({ workspaceId: ws.id, userId, role: "owner", title: v.title, createdAt: now });
    const [b] = await tx.insert(boards).values({ workspaceId: ws.id, ...STARTER.board, createdBy: userId, position: generateNKeysBetween(null, null, 1)[0] as string, createdAt: now, updatedAt: now }).returning();
    if (!b) throw new Error("board insert returned nothing");
    const lp = generateNKeysBetween(null, null, STARTER.lists.length), lb = generateNKeysBetween(null, null, STARTER.labels.length);
    await tx.insert(lists).values(STARTER.lists.map((name, i) => ({ boardId: b.id, name, position: lp[i] as string, createdAt: now, updatedAt: now })));
    await tx.insert(labels).values(STARTER.labels.map(([name, color], i) => ({ boardId: b.id, name, color, position: lb[i] as string, createdAt: now })));
    return ws;
  });
}

// the caller's membership, or 404 (never reveal that a workspace exists to someone outside it)
// 1.19.0: the workspace's plan as its limits apply (exempt workspaces count as Pro) and how many boards are read-only
async function planFields(d: Deps, workspaceId: string) {
  const p = await planOf(d, workspaceId);
  return { plan: p?.plan ?? "free", exempt: !!p?.exempt, readOnlyBoards: (await readOnlyBoardIds(d, workspaceId)).size };
}

export async function membership(c: C, workspaceId: string) {
  const u = requireUser(c);
  if (!z.string().uuid().safeParse(workspaceId).success) return fail(404, "not_found", "Page not found.");
  const [m] = await c.get("deps").db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, u.id)));
  if (!m) return fail(404, "not_found", "Page not found.");
  return { user: u, role: m.role, workspaceId };
}

async function memberOf(c: C, workspaceId: string, userId: string) {
  if (!z.string().uuid().safeParse(userId).success) return fail(404, "not_found", "No such member.");
  const [m] = await c.get("deps").db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));
  return m ?? fail(404, "not_found", "No such member.");
}

const forbid = (msg = "You don't have permission to do that."): never => fail(403, "forbidden", msg);

// a guest invited to one board gets "<inviter> shared <board> with you"; everyone else the workspace invite
async function inviteMail(d: Pick<Deps, "db" | "env">, inv: { email: string; role: Role; boardId: string | null }, token: string, wsName: string, inviter: string) {
  if (inv.role === "guest" && inv.boardId) {
    const [b] = await d.db.select({ name: boards.name }).from(boards).where(eq(boards.id, inv.boardId));
    if (b) return guestInviteEmail(d.env.appUrl, inv.email, token, { inviter, workspace: wsName, board: b.name });
  }
  return inviteEmail(d.env.appUrl, inv.email, token, inviter, wsName, inv.role);
}
// false when the email couldn't be sent (logged): the invite stands, and the inviter is told so they can Resend
async function sendInvite(c: C, inv: { id: string; email: string; role: Role; boardId: string | null }, wsName: string, inviter: string): Promise<boolean> {
  const d = c.get("deps"), token = newToken();
  // a new link: the old one (and any reminder link) stops working; the reminder is not sent again
  await d.db.update(invitations).set({ tokenHash: hashToken(token), reminderTokenHash: null, expiresAt: new Date(d.now().getTime() + INVITE_MS) }).where(eq(invitations.id, inv.id));
  return sendQuiet(d.mailer, await inviteMail(d, inv, token, wsName, inviter));
}

// invite-reminder (design/emails README): one nudge 3 days after an invite nobody accepted; its own link, so the first
// email's link keeps working. Claimed with one UPDATE per invite, so two processes never both send it.
export const REMIND_AFTER_MS = 3 * 86400e3;
// with the inngest driver: a timer for this invite's reminder (src/server/inngest.ts); accepting cancels it
const inviteTimer = (db: Deps["db"], inv: { id: string; createdAt: Date }, ws: string) => jobEvent(db, "invite.created", { id: inv.id, ws, at: new Date(inv.createdAt.getTime() + REMIND_AFTER_MS).toISOString() });
export async function sendInviteReminders(d: Pick<Deps, "db" | "mailer" | "env">, now: Date) {
  const due = await d.db.select({ i: invitations, w: workspaces.name, by: users.name }).from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId)).innerJoin(users, eq(users.id, invitations.invitedBy))
    .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), isNull(invitations.remindedAt), gt(invitations.expiresAt, now), lt(invitations.createdAt, new Date(now.getTime() - REMIND_AFTER_MS)))).limit(200);
  let sent = 0;
  for (const r of due) {
    const token = newToken();
    const [won] = await d.db.update(invitations).set({ remindedAt: now, reminderTokenHash: hashToken(token) }).where(and(eq(invitations.id, r.i.id), isNull(invitations.remindedAt))).returning({ id: invitations.id });
    if (!won) continue;
    await sendQuiet(d.mailer, inviteReminderEmail(d.env.appUrl, r.i.email, token, { inviter: r.by, workspace: r.w, sentAt: r.i.createdAt, expiresAt: r.i.expiresAt, now }));
    sent++;
  }
  return { inviteReminders: sent };
}

// an invite sent without a request (Trello import: people picked as "Invite as member/guest"); false when already a member
export async function inviteDirect(d: Pick<Deps, "db" | "mailer" | "env" | "now">, v: { workspaceId: string; email: string; role: "member" | "guest"; boardId: string | null; invitedBy: string; inviterName: string }) {
  const email = normEmail(v.email);
  const [already] = await d.db.select({ id: users.id }).from(users).innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id)).where(and(eq(users.email, email), eq(workspaceMembers.workspaceId, v.workspaceId)));
  if (already) return false;
  await d.db.update(invitations).set({ revokedAt: d.now() }).where(and(eq(invitations.workspaceId, v.workspaceId), eq(invitations.email, email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
  const token = newToken();
  const [inv] = await d.db.insert(invitations).values({ workspaceId: v.workspaceId, email, role: v.role, boardId: v.boardId, invitedBy: v.invitedBy, tokenHash: hashToken(token), expiresAt: new Date(d.now().getTime() + INVITE_MS), createdAt: d.now() }).returning({ id: invitations.id, createdAt: invitations.createdAt });
  if (inv) await inviteTimer(d.db, inv, v.workspaceId);
  const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, v.workspaceId));
  await sendQuiet(d.mailer, await inviteMail(d, { email, role: v.role, boardId: v.boardId }, token, w?.name ?? "", v.inviterName));
  return true;
}

// resend and revoke: whoever may send that kind of invite (staff), or the member who sent it
const mayManageInvite = (m: { role: Role; user: { id: string } }, inv: { role: Role; invitedBy: string }) => can(m.role, "inviteMembers", { newRole: inv.role }) || (m.role !== "guest" && inv.invitedBy === m.user.id);
const invitePublic = (i: typeof invitations.$inferSelect) => ({ id: i.id, email: i.email, role: i.role, boardId: i.boardId, expiresAt: i.expiresAt, createdAt: i.createdAt });

export const ws = new Hono<AppEnv>()

  // onboarding step 1: name the workspace and pick your role; the Create workspace dialog also picks its colour
  .post("/workspaces", async (c) => {
    const u = requireUser(c);
    await limit(c, `ws:${u.id}`, 20, 3600e3);
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Name your workspace.").max(60), title: z.enum(TITLES).default("Product manager"), decisionsOnly: z.boolean().default(false), slug: slugField.optional(), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional() }));
    // a short name asked for at creation that someone has: say so, with a free one to try (never which workspace has it)
    if (v.slug && await slugOwner(c.get("deps").db, v.slug)) return fail(409, "slug_taken", `${v.slug} is taken. Try ${await freeSlug(c.get("deps").db, v.slug)}.`, "slug");
    const w = await createWorkspace(c, u.id, v);
    await audit(c, "workspace_created", { workspaceId: w.id });
    return c.json({ workspace: { id: w.id, name: w.name, slug: w.slug, color: w.color, role: "owner", decisionsOnly: w.decisionsOnly } }, 201);
  })

  // is a short name free? Before a workspace exists (onboarding, Create workspace) or for one you run (Settings ›
  // Workspace, ?for=<id>). "taken" names no workspace, so the answer is the same for one you're in and one you aren't.
  .get("/workspace-slugs/check", async (c) => {
    const u = requireUser(c);
    await limit(c, `wsslug:${u.id}`, 120, 60e3);
    const d = c.get("deps"), raw = (c.req.query("slug") ?? "").trim().toLowerCase(), name = c.req.query("name");
    let mine: string | null = null;
    const forId = c.req.query("for");
    if (forId) { const m = await membership(c, forId); if (m.role !== "owner" && m.role !== "admin") forbid(); mine = m.workspaceId; }
    if (!raw) return c.json({ slug: name ? await freeSlug(d.db, wsSlugFrom(name), mine) : "", ok: !!name });
    const problem = raw.length > 64 ? WS_SLUG_LONG : wsSlugProblem(raw);
    if (problem) return c.json({ slug: raw, ok: false, reason: "invalid", message: problem });
    const owner = await slugOwner(d.db, raw);
    if (!owner || owner === mine) return c.json({ slug: raw, ok: true });
    return c.json({ slug: raw, ok: false, reason: "taken", suggestion: await freeSlug(d.db, raw, mine) });
  })

  // /w/<ref>/…: the workspace behind a short name, an earlier one, or a uuid; 404 alike for unknown and not yours
  .get("/workspace-slugs/:ref", async (c) => {
    const u = requireUser(c);
    const w = await resolveWorkspaceRef(c.get("deps").db, c.req.param("ref"), u.id);
    if (!w) return fail(404, "not_found", "Page not found.");
    return c.json({ workspace: w });
  })

  .get("/workspaces/:id", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const [w] = await c.get("deps").db.select().from(workspaces).where(eq(workspaces.id, m.workspaceId));
    const billing = c.get("deps").env.billingEnabled;
    return c.json({ workspace: { id: w?.id, name: w?.name, slug: w?.slug, color: w?.color, decisionsOnly: w?.decisionsOnly, startPage: w?.startPage ?? "home", minimalEmail: !!w?.minimalEmail, ...(billing ? await planFields(c.get("deps"), m.workspaceId) : {}) }, role: m.role });
  })
  .patch("/workspaces/:id", async (c) => {
    const m = await membership(c, c.req.param("id"));
    if (m.role !== "owner" && m.role !== "admin") forbid();
    const v = await body(c, z.object({ name: z.string().trim().min(1).max(60).optional(), slug: slugField.optional(), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(), decisionsOnly: z.boolean().optional(), startPage: z.enum(["home", "decisions"]).optional(), minimalEmail: z.boolean().optional() }));
    const d = c.get("deps");
    if (v.slug !== undefined) {
      // a new short name: free, or one this workspace had before; the old one stays this workspace's, so its links keep working
      const [w] = await d.db.select({ slug: workspaces.slug }).from(workspaces).where(eq(workspaces.id, m.workspaceId));
      const owner = await slugOwner(d.db, v.slug);
      if (owner && owner !== m.workspaceId) return fail(409, "slug_taken", `${v.slug} is taken. Try ${await freeSlug(d.db, v.slug, m.workspaceId)}.`, "slug");
      if (w && w.slug !== v.slug) {
        try {
          await d.db.transaction(async (tx) => {
            await tx.delete(workspaceSlugAliases).where(and(eq(workspaceSlugAliases.slug, v.slug as string), eq(workspaceSlugAliases.workspaceId, m.workspaceId)));
            await tx.insert(workspaceSlugAliases).values({ slug: w.slug, workspaceId: m.workspaceId, createdAt: d.now() }).onConflictDoNothing();
            await tx.update(workspaces).set({ slug: v.slug as string, updatedAt: d.now() }).where(eq(workspaces.id, m.workspaceId));
          });
        } catch (e) {
          // two people picked the same free name at once: the unique index lets one win
          if (isUniqueViolation(e)) return fail(409, "slug_taken", `${v.slug} was just taken. Try another.`, "slug");
          throw e;
        }
        await audit(c, "workspace_slug_changed", { workspaceId: m.workspaceId, target: `${w.slug} -> ${v.slug}` });
      }
      delete v.slug;
    }
    await d.db.update(workspaces).set({ ...v, updatedAt: d.now() }).where(eq(workspaces.id, m.workspaceId));
    if (Object.keys(v).length) await audit(c, "workspace_updated", { workspaceId: m.workspaceId, target: Object.keys(v).join(",") });
    return c.json({ ok: true });
  })
  .delete("/workspaces/:id", async (c) => {
    const m = await membership(c, c.req.param("id"));
    if (!can(m.role, "deleteWorkspace")) forbid("Only the owner can delete the workspace.");
    const v = await body(c, z.object({ confirm: z.string() }));
    const d = c.get("deps");
    const [w] = await d.db.select().from(workspaces).where(eq(workspaces.id, m.workspaceId));
    if (!w || v.confirm.trim() !== w.name) return fail(400, "confirm_mismatch", "Type the workspace name to confirm.", "confirm");
    const everyone = await d.db.select({ email: users.email }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, w.id));
    // the rows go with the workspace; its files are queued in the same transaction and removed right after (src/server/storage-deletions.ts)
    // 1.19.0: a paid workspace's subscription ends now (SPEC §6b scenario 9)
    await cancelOnDelete(d, w);
    const files = await d.db.transaction((tx) => deleteWorkspaces(tx, [w.id], d.now()));
    inBackground("removing a deleted workspace's files", () => removeQueued(d.db, d.storage, d.now(), files));
    await sendQuiet(d.mailer, everyone.map((p) => workspaceDeletedEmail(d.env.appUrl, p.email, { by: m.user.name, workspace: w.name, at: d.now() })));
    await audit(c, "workspace_deleted", { workspaceId: w.id, target: w.name });
    return c.json({ ok: true });
  })

  .get("/workspaces/:id/members", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const d = c.get("deps");
    const people = await d.db.select({ id: users.id, name: users.name, email: users.email, initials: users.initials, avatarColor: users.avatarColor, role: workspaceMembers.role, title: workspaceMembers.title, joinedAt: workspaceMembers.createdAt })
      .from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, m.workspaceId)).orderBy(workspaceMembers.createdAt);
    // guests see the people on their boards only; emails are for staff (§3.1: guests see Settings › Account only)
    const visible = m.role === "guest" ? people.filter((p) => p.role !== "guest" || p.id === m.user.id) : people;
    const staff = m.role === "owner" || m.role === "admin";
    // staff see every pending invite; members see the ones they sent (they can resend or revoke those)
    const pending = m.role === "guest" ? [] : (await d.db.select().from(invitations).where(and(eq(invitations.workspaceId, m.workspaceId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), staff ? undefined : eq(invitations.invitedBy, m.user.id)))).map(invitePublic);
    return c.json({ members: visible.map((p) => staff || p.id === m.user.id ? p : { ...p, email: undefined }), invitations: pending });
  })

  .patch("/workspaces/:id/members/:userId", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const target = await memberOf(c, m.workspaceId, c.req.param("userId"));
    const v = await body(c, z.object({ role: z.enum(["admin", "member", "guest"]).optional(), title: z.string().trim().max(60).nullable().optional(), minimalEmail: z.boolean().optional() }));
    const d = c.get("deps");
    if (v.title !== undefined && target.userId !== m.user.id && m.role !== "owner" && m.role !== "admin") forbid();
    // Settings › Notifications › Minimal email content "Just for you": only ever your own
    if (v.minimalEmail !== undefined && target.userId !== m.user.id) forbid();
    if (v.role && v.role !== target.role) {
      if (!can(m.role, "changeRole", { targetRole: target.role, newRole: v.role })) forbid(target.role === "owner" ? "Transfer ownership to change the owner's role." : undefined);
      await audit(c, "role_changed", { workspaceId: m.workspaceId, target: `${target.userId}:${target.role}->${v.role}` });
    }
    await d.db.update(workspaceMembers).set({ ...(v.role ? { role: v.role } : {}), ...(v.title !== undefined ? { title: v.title || null } : {}), ...(v.minimalEmail !== undefined ? { minimalEmail: v.minimalEmail } : {}) })
      .where(and(eq(workspaceMembers.workspaceId, m.workspaceId), eq(workspaceMembers.userId, target.userId)));
    const told = !!v.role && v.role !== target.role && target.userId !== m.user.id; // role-changed goes to the person
    // guests can't have agents (§3.1 "Connect own agents"): theirs here are removed. The role-changed email says so
    // (one email, not a second agent-removed one); changing your own role gets the agent-removed emails instead.
    let gone = 0, handedOver = 0;
    if (v.role === "guest" && target.role !== "guest") {
      // §3.1 (2026-12-09): open decisions waiting on them go to the workspace owner
      // their agents' board proposals close first: a guest can't create boards
      await closeProposalsOf(d, m.workspaceId, target.userId);
      const [own] = await d.db.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, m.workspaceId), eq(workspaceMembers.role, "owner")));
      if (own) handedOver = (await d.db.update(decisions).set({ toId: own.u, updatedAt: d.now() }).where(and(eq(decisions.workspaceId, m.workspaceId), eq(decisions.toId, target.userId), eq(decisions.status, "open"))).returning({ id: decisions.id })).length;
      gone = await removeOwnersAgents(d, m.workspaceId, target.userId, { by: m.user.name, why: "guest", quiet: told });
    }
    if (told && v.role) {
      const [who] = await d.db.select({ email: users.email }).from(users).where(eq(users.id, target.userId));
      const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, m.workspaceId));
      if (who) await sendQuiet(d.mailer, roleChangedEmail(d.env.appUrl, who.email, { by: m.user.name, workspace: w?.name ?? "", role: v.role, from: target.role, billing: d.env.billingEnabled, agents: gone, handedOver }));
    }
    queueSeatSync(c.get("deps"), m.workspaceId); // 1.19.0: a billed role may have changed
    return c.json({ ok: true });
  })

  // remove someone, or leave (yourself). The owner can't leave or be removed: ownership is transferred first.
  .delete("/workspaces/:id/members/:userId", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const target = await memberOf(c, m.workspaceId, c.req.param("userId"));
    const self = target.userId === m.user.id;
    if (target.role === "owner") forbid(self ? "Transfer ownership before you leave." : "The owner can't be removed.");
    if (!self && !can(m.role, "removeMember", { targetRole: target.role })) forbid();
    const d = c.get("deps");
    if (self) {
      const [n] = await d.db.select({ n: sql<number>`count(*)::int` }).from(workspaceMembers).where(eq(workspaceMembers.userId, m.user.id));
      if ((n?.n ?? 0) < 2) return fail(409, "last_workspace", "This is your only workspace, so you can't leave it.");
    }
    if (!self) {
      // someone else removes them: access ends now, Undo puts everything back for a few seconds (src/server/removals.ts);
      // the emails go once that window has passed
      const undo = await removeMember(d, m.workspaceId, target, m.user);
      await audit(c, "member_removed", { workspaceId: m.workspaceId, target: target.userId });
      queueSeatSync(c.get("deps"), m.workspaceId);
    return c.json({ ok: true, undo });
    }
    await d.db.transaction(async (tx) => {
      await tx.delete(boardMembers).where(and(eq(boardMembers.userId, target.userId), sql`${boardMembers.boardId} in (select id from boards where workspace_id = ${m.workspaceId})`));
      await tx.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, m.workspaceId), eq(workspaceMembers.userId, target.userId)));
      // open decisions waiting on someone who leaves, and the cards they own, go to the owner (§3.1)
      const heir = (await tx.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, m.workspaceId), eq(workspaceMembers.role, "owner"))))[0]?.u;
      if (heir) await tx.update(decisions).set({ toId: heir, updatedAt: d.now() }).where(and(eq(decisions.workspaceId, m.workspaceId), eq(decisions.toId, target.userId), eq(decisions.status, "open"), sql`${decisions.kind} not in ('board', 'memory')`)); // a board proposal stays its agent owner's
      if (heir) await tx.update(cards).set({ ownerId: heir, updatedAt: d.now() }).where(and(eq(cards.workspaceId, m.workspaceId), eq(cards.ownerId, target.userId)));
    });
    await audit(c, "member_left", { workspaceId: m.workspaceId, target: target.userId });
    await removeOwnersAgents(d, m.workspaceId, target.userId, { by: m.user.name, why: "left" });
    queueSeatSync(c.get("deps"), m.workspaceId);
    return c.json({ ok: true });
  })

  // Undo a removal (a person or an agent, or one of the smaller actions in src/server/removals.ts) within its window: only
  // the person who did it, still in the workspace, with the permission the action needed
  .post("/removals/:rid/undo", async (c) => {
    const u = requireUser(c);
    const rid = c.req.param("rid");
    if (!z.string().uuid().safeParse(rid).success) return fail(404, "not_found", "Nothing to undo.");
    const out = await undoRemoval(c.get("deps"), rid, u, (ws) => membership(c, ws));
    await audit(c, "removal_undone", { workspaceId: out.workspaceId, target: rid });
    if (out.workspaceId) queueSeatSync(c.get("deps"), out.workspaceId);
    return c.json({ ok: true, kind: out.kind, subjectId: out.subjectId, agents: out.agents });
  })

  // exactly one owner: the old owner becomes an admin
  .post("/workspaces/:id/transfer", async (c) => {
    const m = await membership(c, c.req.param("id"));
    if (!can(m.role, "transferOwnership")) forbid("Only the owner can transfer ownership.");
    const v = await body(c, z.object({ userId: z.string().uuid() }));
    const target = await memberOf(c, m.workspaceId, v.userId);
    if (target.userId === m.user.id) return fail(400, "invalid", "You're already the owner.");
    if (target.role === "guest") return fail(400, "guest_owner", "Make them a member first. Guests can't own a workspace.");
    const d = c.get("deps");
    await d.db.transaction(async (tx) => {
      await tx.update(workspaceMembers).set({ role: "admin" }).where(and(eq(workspaceMembers.workspaceId, m.workspaceId), eq(workspaceMembers.userId, m.user.id)));
      await tx.update(workspaceMembers).set({ role: "owner" }).where(and(eq(workspaceMembers.workspaceId, m.workspaceId), eq(workspaceMembers.userId, target.userId)));
    });
    await audit(c, "ownership_transferred", { workspaceId: m.workspaceId, target: target.userId });
    const [who] = await d.db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, target.userId));
    const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, m.workspaceId));
    if (who) await sendQuiet(d.mailer, [
      ownershipTransferredEmail(d.env.appUrl, who.email, { by: m.user.name, workspace: w?.name ?? "", youAreOwner: true, newOwner: who.name }),
      ownershipTransferredEmail(d.env.appUrl, m.user.email, { by: m.user.name, workspace: w?.name ?? "", youAreOwner: false, newOwner: who.name, at: d.now(), billing: d.env.billingEnabled }),
    ]);
    return c.json({ ok: true });
  })

  .post("/workspaces/:id/invitations", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const v = await body(c, z.object({ email: z.string().trim().toLowerCase().email("Enter a valid email address."), role: z.enum(["admin", "member", "guest"]).default("member"), boardId: z.string().uuid().optional() }));
    // §3.1: staff invite people; anyone who can share a board (not guests) can invite a guest to that board
    const boardGuest = v.role === "guest" && !!v.boardId && can(m.role, "shareBoard");
    if (!boardGuest && !can(m.role, "inviteMembers", { newRole: v.role })) forbid(v.role === "admin" ? "Only the owner can invite admins." : undefined);
    await limit(c, `invite:${m.user.id}`, 50, 3600e3);
    const d = c.get("deps");
    if (v.role === "guest" && !v.boardId) return fail(400, "board_required", "Pick the board to share with this guest.", "boardId");
    if (v.boardId) {
      const [b] = await d.db.select().from(boards).where(and(eq(boards.id, v.boardId), eq(boards.workspaceId, m.workspaceId), isNull(boards.deletedAt)));
      const mem = b ? (await d.db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, b.id))).map((r) => r.u) : [];
      if (!b || !canSee({ visibility: b.visibility, memberIds: mem }, { userId: m.user.id, role: m.role })) return fail(404, "not_found", "No such board.", "boardId");
    }
    const [already] = await d.db.select({ id: users.id }).from(users).innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id)).where(and(eq(users.email, v.email), eq(workspaceMembers.workspaceId, m.workspaceId)));
    if (already) return fail(409, "already_member", "They're already in this workspace.", "email");
    // a new invite to the same address replaces the pending one
    await d.db.update(invitations).set({ revokedAt: d.now() }).where(and(eq(invitations.workspaceId, m.workspaceId), eq(invitations.email, v.email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
    const [inv] = await d.db.insert(invitations).values({ workspaceId: m.workspaceId, email: v.email, role: v.role, boardId: v.boardId ?? null, invitedBy: m.user.id, tokenHash: hashToken(newToken()), expiresAt: new Date(d.now().getTime() + INVITE_MS), createdAt: d.now() }).returning();
    if (!inv) throw new Error("invitation insert returned nothing");
    await inviteTimer(d.db, inv, m.workspaceId);
    const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, m.workspaceId));
    const emailSent = await sendInvite(c, inv, w?.name ?? "", m.user.name);
    await audit(c, "invited", { workspaceId: m.workspaceId, target: `${v.email}:${v.role}` });
    return c.json({ invitation: invitePublic(inv), emailSent }, 201);
  })
  .post("/workspaces/:id/invitations/:inv/resend", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const d = c.get("deps");
    if (!z.string().uuid().safeParse(c.req.param("inv")).success) return fail(404, "not_found", "No such invite.");
    const [inv] = await d.db.select().from(invitations).where(and(eq(invitations.id, c.req.param("inv")), eq(invitations.workspaceId, m.workspaceId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
    if (!inv) return fail(404, "not_found", "No such invite.");
    if (!mayManageInvite(m, inv)) forbid();
    await limit(c, `resend-invite:${inv.id}`, 1, 30e3);
    const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, m.workspaceId));
    // a new link; the old one stops working. Here sending is the whole point, so a failed email is an error to retry
    if (!(await sendInvite(c, inv, w?.name ?? "", m.user.name))) return fail(503, "email_failed", `The invite email to ${inv.email} couldn't be sent. Try Resend again in a minute.`);
    return c.json({ ok: true });
  })
  .delete("/workspaces/:id/invitations/:inv", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const d = c.get("deps");
    if (!z.string().uuid().safeParse(c.req.param("inv")).success) return fail(404, "not_found", "No such invite.");
    const [inv] = await d.db.select().from(invitations).where(and(eq(invitations.id, c.req.param("inv")), eq(invitations.workspaceId, m.workspaceId)));
    if (!inv) return fail(404, "not_found", "No such invite.");
    if (!mayManageInvite(m, inv)) forbid();
    // Undo for a few seconds (src/server/removals.ts) clears revoked_at, so the same link works again; nothing is emailed
    const undo = await d.db.transaction(async (tx) => {
      await tx.update(invitations).set({ revokedAt: d.now() }).where(eq(invitations.id, inv.id));
      return recordUndo(tx, m.workspaceId, inv.id, m.user, { kind: "invite" }, d.now());
    });
    await audit(c, "invite_revoked", { workspaceId: m.workspaceId, target: `${inv.email}:${inv.role}` });
    return c.json({ ok: true, undo });
  });

// /invite/<token>: what the invite page shows, and joining
async function inviteByToken(c: C, token: string) {
  const d = c.get("deps");
  const [row] = await d.db.select({ i: invitations, w: workspaces, by: users }).from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId)).innerJoin(users, eq(users.id, invitations.invitedBy))
    .where(or(eq(invitations.tokenHash, hashToken(token)), eq(invitations.reminderTokenHash, hashToken(token))));
  if (!row) return fail(404, "invite_invalid", "This invite link isn't valid. Ask for a new one.");
  const state = row.i.acceptedAt ? "used" : row.i.revokedAt ? "revoked" : row.i.expiresAt <= d.now() ? "expired" : "ok";
  return { ...row, state } as const;
}

export const invites = new Hono<AppEnv>()
  .get("/invitations/:token", async (c) => {
    await limit(c, `invite-view:${ip(c)}`, 60, 600e3);
    const r = await inviteByToken(c, c.req.param("token"));
    const [acct] = await c.get("deps").db.select({ id: users.id }).from(users).where(eq(users.email, r.i.email));
    return c.json({ state: r.state, email: r.i.email, role: r.i.role, workspace: { name: r.w.name, color: r.w.color }, invitedBy: { name: r.by.name }, account: !!acct });
  })
  .post("/invitations/:token/accept", async (c) => {
    await limit(c, `invite-accept:${ip(c)}`, 10, 600e3);
    const r = await inviteByToken(c, c.req.param("token"));
    if (r.state === "used") return fail(410, "invite_used", "This invite was already used. Sign in, or ask for a new invite.");
    if (r.state !== "ok") return fail(410, "invite_expired", `This invite has expired. Ask ${r.by.name} for a new one.`, undefined, { invitedBy: r.by.name });
    const d = c.get("deps");
    let me = c.get("user");
    if (me && normEmail(me.email) !== r.i.email) return fail(403, "wrong_account", `This invite is for ${r.i.email}. Sign out and open the link again.`);
    if (!me) {
      const [acct] = await d.db.select().from(users).where(eq(users.email, r.i.email));
      if (acct) return fail(401, "sign_in_required", "You already have an account. Sign in to join.");
      const v = await body(c, z.object({ name: z.string().trim().min(1, "Enter your name.").max(80), password: z.string().max(256) }));
      await checkNewPassword(c, v.password);
      me = await newUser(c, { name: v.name, email: r.i.email, password: v.password, verified: true }); // invite links count as verified
    }
    const user = me;
    // single use: whoever marks it accepted first wins
    const ok = await d.db.transaction(async (tx) => {
      const [claimed] = await tx.update(invitations).set({ acceptedAt: d.now() }).where(and(eq(invitations.id, r.i.id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, d.now()))).returning();
      if (!claimed) return false;
      await jobEvent(tx, "invite.closed", { id: claimed.id, ws: claimed.workspaceId });
      await tx.insert(workspaceMembers).values({ workspaceId: r.i.workspaceId, userId: user.id, role: r.i.role, createdAt: d.now() }).onConflictDoNothing();
      if (r.i.boardId) await tx.insert(boardMembers).values({ boardId: r.i.boardId, userId: user.id }).onConflictDoNothing();
      if (!user.emailVerifiedAt) await tx.update(users).set({ emailVerifiedAt: d.now() }).where(eq(users.id, user.id));
      return true;
    });
    if (!ok) return fail(410, "invite_used", "This invite was already used. Sign in, or ask for a new invite.");
    if (!c.get("user")) await signIn(c, user.id);
    await audit(c, "invite_accepted", { workspaceId: r.i.workspaceId, actorId: user.id });
    if (r.by.id !== user.id) await sendQuiet(d.mailer, inviteAcceptedEmail(d.env.appUrl, r.by.email, { name: user.name, email: user.email, workspace: r.w.name, role: r.i.role }));
    queueSeatSync(d, r.i.workspaceId);
    return c.json({ workspaceId: r.i.workspaceId, user: publicUser({ ...user, emailVerifiedAt: user.emailVerifiedAt ?? d.now() }) });
  });
