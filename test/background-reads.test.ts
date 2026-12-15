// SPDX-License-Identifier: FSL-1.1-MIT
// Capped background reads: pages walk every row in a stable order, so rows that can't progress never hold back
// the rest, and the memory cap keeps the entries hello ranks first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inArray, isNull } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import { memories, notifications, users } from "../src/server/db/schema.ts";
import { deleteUnverifiedAccounts, UNVERIFIED_KEEP_MS } from "../src/server/retention.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";
import { memoriesFor } from "../src/server/memory.ts";

const person = (i: number, createdAt = new Date()) => ({ email: `p${i}@example.test`, name: `P ${i}`, initials: "PP", avatarColor: "c1", createdAt });

test("unverified accounts are deleted in pages until none are left, not just the first page", async () => {
  const h = await harness();
  const now = h.clock.now();
  const old = new Date(now.getTime() - UNVERIFIED_KEEP_MS - 60e3);
  await h.db.insert(users).values([1, 2, 3, 4, 5].map((i) => person(i, old)));
  assert.equal(await deleteUnverifiedAccounts(h.db, now, 2), 5);
  await h.close();
});

test("notification delivery reaches every person with pending rows, past the first page", async () => {
  const h = await harness();
  const { workspaceId: ws } = await setUp(h);
  const ids = (await h.db.insert(users).values([1, 2, 3].map((i) => person(i))).returning({ id: users.id })).map((r) => r.id);
  // already read in the app: delivery marks them skipped on both channels
  await h.db.insert(notifications).values(ids.map((userId) => ({ workspaceId: ws, userId, type: "import" as const, actorType: "user" as const, text: "Import finished", readAt: h.clock.now() })));
  await deliverPending({ db: h.db, env: h.env, mailer: h.mailer, slack: h.slack }, h.clock.now(), 1);
  const left = await h.db.select({ id: notifications.id }).from(notifications).where(isNull(notifications.emailAt));
  assert.equal(left.length, 0);
  await h.close();
});

test("hello's memory read ranks before its 500-row cap: a workspace rule beats 500 older board facts", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h);
  const board = (await b.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board as { id: string; prefix: string };
  const t0 = Date.now() - 86400e3;
  await h.db.insert(memories).values(Array.from({ length: 500 }, (_, i) => ({ workspaceId: ws, scope: "board" as const, boardId: board.id, title: `Fact ${i}`, type: "fact" as const, authorType: "user" as const, createdAt: new Date(t0 + i) })));
  const [rule] = await h.db.insert(memories).values({ workspaceId: ws, scope: "workspace", title: "Stop at review", type: "rule", authorType: "user" }).returning();
  const out = await memoriesFor({ d: { db: h.db }, agent: { workspaceId: ws } } as Parameters<typeof memoriesFor>[0], board);
  assert.equal(out.entries[0]?.id, rule!.id);
  await h.db.delete(memories).where(inArray(memories.workspaceId, [ws]));
  await h.close();
});
