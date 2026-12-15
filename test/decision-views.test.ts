// SPDX-License-Identifier: FSL-1.1-MIT
// The Decisions inbox filters views in SQL (SPEC §5.2): an old open decision still shows in "For me" behind more than
// a thousand newer ones, view counts come from the server, pages follow a cursor without gaps, search and Home's order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, setUp } from "./helpers.ts";
import { decisions } from "../src/server/db/schema.ts";

type Row = { id: string; title: string; unread: boolean; status: string; archived: boolean };

test("decision views are filtered, counted and paged on the server", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const bd = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board as { id: string };
  const base = { workspaceId: ws, boardId: bd.id, fromType: "user" as const, fromId: user.id };
  const t0 = Date.parse("2026-01-01T00:00:00Z");
  // the old open one waiting on me, then 1,100 newer resolved ones, one archived open one, one open on nobody
  await h.db.insert(decisions).values({ ...base, title: "Old question for me", toId: user.id, status: "open", createdAt: new Date(t0), lastActivityAt: new Date(t0) });
  for (let i = 0; i < 1100; i += 275) {
    await h.db.insert(decisions).values(Array.from({ length: 275 }, (_, k) => ({ ...base, title: `Settled ${i + k}`, toId: user.id, status: "resolved" as const, createdAt: new Date(t0 + 1000), lastActivityAt: new Date(t0 + 60_000 * (i + k + 1)) })));
  }
  await h.db.insert(decisions).values({ ...base, title: "Tidied away", toId: user.id, status: "open", archivedAt: new Date(t0 + 5), createdAt: new Date(t0 + 5), lastActivityAt: new Date(t0 + 5) });
  await h.db.insert(decisions).values({ ...base, title: "Anyone may answer", toId: null, status: "open", createdAt: new Date(t0 + 10), lastActivityAt: new Date(t0 + 10) });

  const get = async (qs: string) => { const r = await owner.get(`/api/workspaces/${ws}/decisions?${qs}`); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json as { decisions: Row[]; next: string | null; total: number; unread: number; counts?: Record<string, number>; view: string | null }; };

  const forMe = await get("view=for-me&counts=1");
  assert.equal(forMe.view, "for-me");
  assert.deepEqual(forMe.decisions.map((r) => r.title), ["Old question for me"]);
  assert.equal(forMe.total, 1);
  assert.deepEqual(forMe.counts, { "for-me": 1, "all-open": 2, resolved: 1100, archived: 1 });
  // an unknown view falls back to the first one
  assert.equal((await get("view=nope")).view, "for-me");
  // the archived view shows only archived ones
  assert.deepEqual((await get("view=archived")).decisions.map((r) => r.title), ["Tidied away"]);

  // pages: newest activity first, every row once
  const seen: string[] = [];
  let next: string | null = null;
  do {
    const p = await get(`status=resolved&limit=200${next ? `&cursor=${encodeURIComponent(next)}` : ""}`);
    assert.ok(p.decisions.length <= 200);
    seen.push(...p.decisions.map((r) => r.title));
    next = p.next;
  } while (next);
  assert.equal(seen.length, 1100);
  assert.equal(new Set(seen).size, 1100);
  assert.equal(seen[0], "Settled 1099");
  assert.equal(seen[1099], "Settled 0");

  // search: the title, the card id or board prefix, and who asked
  assert.deepEqual((await get("view=all-open&q=anyone")).decisions.map((r) => r.title), ["Anyone may answer"]);
  assert.equal((await get("view=resolved&q=Settled%20109")).total, 11);
  assert.equal((await get("view=all-open&q=pay")).total, 2);
  assert.equal((await get("view=all-open&q=ana%20ruiz")).total, 2);
  assert.equal((await get("view=all-open&q=100%25")).total, 0); // % is a character, not a wildcard

  // Home: open and waiting on me, unread first then the longest waiting
  const newer = (await h.db.insert(decisions).values({ ...base, title: "Newer question", toId: user.id, status: "open", createdAt: new Date(t0 + 20), lastActivityAt: new Date(t0 + 20) }).returning())[0]!;
  let home = await get("status=open&waitingOn=me&sort=waiting&limit=8");
  assert.deepEqual(home.decisions.map((r) => r.title), ["Old question for me", "Newer question"]);
  assert.equal(home.unread, 2);
  const old = home.decisions[0]!;
  assert.equal((await owner.post(`/api/decisions/${old.id}/read`, { read: true })).status, 200);
  home = await get("status=open&waitingOn=me&sort=waiting&limit=8");
  assert.deepEqual(home.decisions.map((r) => r.id), [newer.id, old.id]);
  assert.equal(home.unread, 1);

  // no filter: every decision (archived too), in pages of 100
  const all = await get("");
  assert.equal(all.total, 1104);
  assert.equal(all.decisions.length, 100);
  assert.ok(all.next);

  // bad input is refused
  assert.equal((await owner.get(`/api/workspaces/${ws}/decisions?cursor=bogus`)).status, 400);
  assert.equal((await owner.get(`/api/workspaces/${ws}/decisions?limit=500`)).status, 400);
  // another workspace's member sees none of it
  const other = browser(h);
  assert.equal((await other.get(`/api/workspaces/${ws}/decisions`)).status, 401);
});
