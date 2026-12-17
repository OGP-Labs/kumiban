// SPDX-License-Identifier: FSL-1.1-MIT
// Free plan limits (SPEC §6b), checked only while billing is on (BILLING_ENABLED); with billing off there are none.
// One place for the counts and the 409 `plan_limit` messages, used by New board, approving a board proposal and moving a
// board into another workspace (§6b scenario 11).
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Deps } from "./http.ts";
import { boards, workspaces } from "./db/schema.ts";
import { FREE_BOARDS, boardLimitMessage } from "../shared/boards.ts";
import { isExempt } from "./billing.ts";

export { FREE_BOARDS, boardLimitMessage };

type D = Pick<Deps, "db" | "env">;
// the workspace's name when it is on Free and billing is on; null when no limit applies
// (1.19.0: an exempt workspace, BILLING_EXEMPT_DOMAINS, counts as Pro)
async function freeWorkspace(d: D, workspaceId: string): Promise<string | null> {
  if (!d.env.billingEnabled) return null;
  if (await isExempt(d, workspaceId)) return null;
  const [w] = await d.db.select({ plan: workspaces.plan, name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return w?.plan === "free" ? w.name : null;
}

// Free: 3 boards that aren't archived or deleted. True when one more board would go over.
export async function overFreeLimit(d: D, workspaceId: string): Promise<boolean> {
  if (!(await freeWorkspace(d, workspaceId))) return false;
  const [n] = await d.db.select({ n: sql<number>`count(*)::int` }).from(boards).where(and(eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt), isNull(boards.archivedAt)));
  return (n?.n ?? 0) >= FREE_BOARDS;
}
