// SPDX-License-Identifier: FSL-1.1-MIT
// The Agents emails (design/emails README, always sent to the agent's owner): agent-connected (security) when a sign-in
// is approved or a token agent makes its first call, agent-removed when someone else removes or disconnects it.
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Deps } from "../http.ts";
import { agents, decisions, users, workspaceMembers, workspaces } from "../db/schema.ts";
import { visibleBoards } from "../routes/boards.ts";
import { queueFiles, removeQueued } from "../storage-deletions.ts";
import { agentConnectedEmail, agentRemovedEmail } from "../email/account.ts";
import type { AgentGoneWhy } from "../email/account.ts";
import { sendQuiet } from "../email/send.ts";

type Agent = typeof agents.$inferSelect;
async function ownerAndWs(d: Pick<Deps, "db">, a: Pick<Agent, "ownerId" | "workspaceId">) {
  const [o] = await d.db.select({ email: users.email, role: workspaceMembers.role }).from(users).innerJoin(workspaceMembers, and(eq(workspaceMembers.userId, users.id), eq(workspaceMembers.workspaceId, a.workspaceId))).where(eq(users.id, a.ownerId));
  const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, a.workspaceId));
  return o && w ? { owner: o, ws: w.name } : null;
}
// tokenRevoked: a token agent was reconnected by sign-in and its old token was revoked at once (SPEC §11d item 24)
export async function mailAgentConnected(d: Pick<Deps, "db" | "mailer" | "env" | "now">, agentId: string, o: { tokenRevoked?: boolean } = {}) {
  const [a] = await d.db.select().from(agents).where(eq(agents.id, agentId));
  if (!a) return;
  const x = await ownerAndWs(d, a);
  if (!x) return;
  const vis = await visibleBoards(d.db, a.workspaceId, { userId: a.ownerId, role: x.owner.role });
  const scoped = a.boardScope?.length ? vis.filter((b) => a.boardScope?.includes(b.id)) : vis;
  const can = [a.permCreate && "create cards", a.permMove && "move cards", a.permPost && "comment", "ask you to decide"].filter((s): s is string => !!s);
  await sendQuiet(d.mailer, agentConnectedEmail(d.env.appUrl, x.owner.email, { agent: a.name, workspace: x.ws, boards: scoped.length, allBoards: !a.boardScope?.length, at: d.now(), can, tokenRevoked: !!o.tokenRevoked }));
}
export async function mailAgentRemoved(d: Pick<Deps, "db" | "mailer" | "env">, a: Pick<Agent, "ownerId" | "workspaceId" | "name">, by: { id: string; name: string }) {
  if (by.id === a.ownerId) return; // you removed your own agent: nothing to tell you
  const x = await ownerAndWs(d, a);
  if (x) await sendQuiet(d.mailer, agentRemovedEmail(d.env.appUrl, x.owner.email, { agent: a.name, workspace: x.ws, by: by.name }));
}

// An agent never outlives its owner's place in the workspace: when the owner leaves, is removed or becomes a guest,
// their agents there are removed (open questions withdrawn, tokens and sign-ins gone with the row) and the owner gets
// agent-removed, saying why. quiet: no email (account deletion sends one summary instead; role-changed to guest says
// it in that email). Returns how many went.
export async function removeOwnersAgents(d: Pick<Deps, "db" | "mailer" | "env" | "now" | "storage">, workspaceId: string, ownerId: string, o: { by: string; why: Exclude<AgentGoneWhy, "agent">; quiet?: boolean }) {
  const gone = await d.db.select().from(agents).where(and(eq(agents.workspaceId, workspaceId), eq(agents.ownerId, ownerId), isNull(agents.removedAt)));
  if (!gone.length) return 0;
  const ids = gone.map((a) => a.id);
  await d.db.update(decisions).set({ status: "withdrawn", updatedAt: d.now() }).where(and(eq(decisions.workspaceId, workspaceId), eq(decisions.fromType, "agent"), inArray(decisions.fromId, ids), eq(decisions.status, "open")));
  // pictures are queued with the delete, so a store that fails now is retried by the job (src/server/storage-deletions.ts)
  const files = await d.db.transaction(async (tx) => {
    await tx.delete(agents).where(and(eq(agents.workspaceId, workspaceId), inArray(agents.id, ids)));
    return queueFiles(tx, gone.map((a) => a.pictureKey), d.now());
  });
  await removeQueued(d.db, d.storage, d.now(), files);
  if (o.quiet) return gone.length;
  const [[owner], [w]] = await Promise.all([
    d.db.select({ email: users.email, deletedAt: users.deletedAt }).from(users).where(eq(users.id, ownerId)),
    d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId)),
  ]);
  if (owner && !owner.deletedAt && w) await sendQuiet(d.mailer, gone.map((a) => agentRemovedEmail(d.env.appUrl, owner.email, { agent: a.name, workspace: w.name, by: o.by, why: o.why })));
  return gone.length;
}
