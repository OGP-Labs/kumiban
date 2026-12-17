// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Account (SPEC §7 Settings modal): Sign-in methods (Google disconnect, sign out everywhere else) and
// Delete account. Connecting Google starts at /api/auth/google/start?link=1 (routes/google.ts).
import { queueSeatSync } from "../billing.ts";
import { Hono } from "hono";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, body, clearCookie, fail, limit, requireUser } from "../http.ts";
import { boardMembers, decisions, emailTokens, notifications, slackLinks, unsubscribeTokens, userNotificationPrefs, users, workspaceMembers, workspaces } from "../db/schema.ts";
import { checkPassword } from "../auth/password.ts";
import { revokeAllSessions } from "../auth/session.ts";
import { accountDeletedEmail } from "../email/account.ts";
import { inBackground, sendQuiet } from "../email/send.ts";
import { deleteWorkspaces, removeQueued } from "../storage-deletions.ts";
import { removeOwnersAgents } from "../agents/mail.ts";
import { publicUser } from "./auth.ts";
import { emit } from "../live.ts";

export const DELETED_NAME = "Deleted user";

// workspaces this person owns that have anyone else in them: deleting the account waits until those are handed over
async function ownedShared(c: C, userId: string) {
  const db = c.get("deps").db;
  return db.select({ id: workspaces.id, name: workspaces.name }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.role, "owner"),
      sql`exists (select 1 from ${workspaceMembers} o where o.workspace_id = ${workspaceMembers.workspaceId} and o.user_id <> ${userId})`));
}

export const account = new Hono<AppEnv>()
  .post("/auth/signout-others", async (c) => {
    const u = requireUser(c);
    await revokeAllSessions(c.get("deps").db, u.id, c.get("sessionId") ?? undefined);
    await audit(c, "signout_others", { actorId: u.id });
    return c.json({ ok: true });
  })

  // Google can only be disconnected when a password is set: it must never be the last way in
  .delete("/me/google", async (c) => {
    const u = requireUser(c);
    if (!u.googleSub) return c.json({ user: publicUser(u) });
    if (!u.passwordHash) return fail(409, "only_sign_in", "Set a password first. Google is the only way you sign in.");
    const d = c.get("deps");
    const [row] = await d.db.update(users).set({ googleSub: null, updatedAt: d.now() }).where(eq(users.id, u.id)).returning();
    await audit(c, "google_disconnected", { actorId: u.id });
    return c.json({ user: publicUser(row!) });
  })

  .get("/me/deletion", async (c) => {
    const u = requireUser(c);
    return c.json({ blockedBy: await ownedShared(c, u.id) });
  })

  // Delete account: confirmed with the password (or, without one, by typing the email). Workspaces only this person is
  // in go with it; everywhere else they leave (open questions to them go to the owner), their agents and tokens are
  // deleted, and the row stays anonymised so cards, comments and answers keep an author shown as "Deleted user".
  .delete("/me", async (c) => {
    const u = requireUser(c);
    const d = c.get("deps");
    const v = await body(c, z.object({ password: z.string().max(256).optional(), confirm: z.string().max(300).optional() }));
    await limit(c, `delete-account:${u.id}`, 10, 3600e3);
    if (u.passwordHash) {
      if (!(await checkPassword(u.passwordHash, v.password ?? ""))) return fail(403, "wrong_password", "That password isn't right.", "password");
    } else if ((v.confirm ?? "").trim().toLowerCase() !== u.email) return fail(400, "confirm_mismatch", "Type your email exactly to confirm.", "confirm");
    const blocked = await ownedShared(c, u.id);
    if (blocked.length) return fail(409, "owns_workspace", `You own ${blocked.map((w) => w.name).join(" and ")}. Make someone else the owner or delete ${blocked.length > 1 ? "those workspaces" : "it"} first.`);

    const mine = await d.db.select({ id: workspaces.id, name: workspaces.name, role: workspaceMembers.role }).from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId)).where(eq(workspaceMembers.userId, u.id));
    let agentCount = 0;
    for (const w of mine) agentCount += await removeOwnersAgents(d, w.id, u.id, { by: u.name, why: "left", quiet: true });
    const solo = mine.filter((w) => w.role === "owner").map((w) => w.id); // owned and nobody else in it (checked above)
    const rest = mine.filter((w) => w.role !== "owner").map((w) => w.id);
    const now = d.now();
    const files = await d.db.transaction(async (tx) => {
      // workspaces only this person is in go for good, with their files (src/server/storage-deletions.ts)
      const queued = await deleteWorkspaces(tx, solo, now);
      for (const wsId of rest) {
        const [owner] = await tx.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, wsId), eq(workspaceMembers.role, "owner")));
        if (owner) await tx.update(decisions).set({ toId: owner.u, updatedAt: now }).where(and(eq(decisions.workspaceId, wsId), eq(decisions.toId, u.id), eq(decisions.status, "open"), sql`${decisions.kind} not in ('board', 'memory')`));
      }
      await tx.delete(boardMembers).where(eq(boardMembers.userId, u.id));
      await tx.delete(workspaceMembers).where(eq(workspaceMembers.userId, u.id));
      await tx.delete(emailTokens).where(eq(emailTokens.userId, u.id));
      await tx.delete(notifications).where(eq(notifications.userId, u.id));
      await tx.delete(userNotificationPrefs).where(eq(userNotificationPrefs.userId, u.id));
      await tx.delete(slackLinks).where(eq(slackLinks.userId, u.id));
      await tx.delete(unsubscribeTokens).where(eq(unsubscribeTokens.userId, u.id));
      // the address is freed for a new sign-up; nothing that could sign in is left on the row
      await tx.update(users).set({ email: `deleted-${u.id}@deleted.invalid`, name: DELETED_NAME, initials: "?", passwordHash: null, googleSub: null, emailVerifiedAt: null, tipsDismissed: [], deletedAt: now, updatedAt: now }).where(eq(users.id, u.id));
      return queued;
    });
    inBackground("removing a deleted account's workspace files", () => removeQueued(d.db, d.storage, d.now(), files));
    await revokeAllSessions(d.db, u.id);
    // open live streams (this person's other tabs) re-check access and close; other members refresh their lists
    for (const wsId of rest) await emit(d.db, { type: "access", ws: wsId }).catch(() => {});
    for (const wsId of rest) queueSeatSync(d, wsId); // 1.19.0: one billed seat fewer on Pro
    clearCookie(c);
    await audit(c, "account_deleted", { actorId: u.id, target: `${mine.length} workspaces` });
    await sendQuiet(d.mailer, accountDeletedEmail(d.env.appUrl, u.email, { workspaces: mine.map((w) => w.name), agents: agentCount, at: now }));
    return c.json({ ok: true });
  });

