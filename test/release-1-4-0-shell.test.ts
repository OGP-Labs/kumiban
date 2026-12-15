// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0 shell, Home and search: the search palette's decision line, Home tiles' new-decision count, and the
// Create workspace dialog's colour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { decisions } from "../src/server/db/schema.ts";

type B = ReturnType<typeof browser>;

async function join(h: H, owner: B, ws: string, email: string, name: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role: "member" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h, "203.0.113.77");
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name, password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
async function newBoard(b: B, ws: string, name: string) {
  const r = await b.post(`/api/workspaces/${ws}/boards`, { name });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.board.id as string;
}
async function decide(h: H, v: { ws: string; boardId: string; from: string; to: string; title: string; status?: "open" | "resolved" | "withdrawn" }) {
  const at = new Date("2026-12-08T12:00:00Z");
  const [d] = await h.db.insert(decisions).values({ workspaceId: v.ws, boardId: v.boardId, fromType: "user", fromId: v.from, toId: v.to, title: v.title, context: "", status: v.status ?? "open", createdAt: at, lastActivityAt: at }).returning();
  return d!.id;
}

test("search: a decision's line names who asked and whom, then waiting / resolved / withdrawn", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h, { name: "Ana Ruiz" });
  const { id: mo } = await join(h, owner, ws, "mo@example.test", "Mo Patel");
  const bd = await newBoard(owner, ws, "Payments");
  await decide(h, { ws, boardId: bd, from: mo, to: user.id, title: "Pick a refund window" });
  await decide(h, { ws, boardId: bd, from: user.id, to: mo, title: "Pick a refund copy", status: "resolved" });
  await decide(h, { ws, boardId: bd, from: user.id, to: mo, title: "Pick a refund email", status: "withdrawn" });
  const s = (await owner.get(`/api/workspaces/${ws}/search?q=refund`)).json as { decisions: { title: string; line: string }[] };
  const line = (t: string) => s.decisions.find((d) => d.title === t)?.line;
  assert.equal(line("Pick a refund window"), "Mo Patel → you · waiting");
  assert.equal(line("Pick a refund copy"), "Ana Ruiz → Mo · resolved");
  assert.equal(line("Pick a refund email"), "Ana Ruiz → Mo · withdrawn");
  // the empty state's Waiting on you carries the same line
  const e = (await owner.get(`/api/workspaces/${ws}/search?q=`)).json as { waiting: { line: string }[] };
  assert.deepEqual(e.waiting.map((d) => d.line), ["Mo Patel → you · waiting"]);
  await h.close();
});

test("home tiles: waitingNew counts the decisions waiting on you that you haven't opened", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const { id: mo } = await join(h, owner, ws, "mo@example.test", "Mo Patel");
  const bd = await newBoard(owner, ws, "Payments");
  const a = await decide(h, { ws, boardId: bd, from: mo, to: user.id, title: "A" });
  await decide(h, { ws, boardId: bd, from: mo, to: user.id, title: "B" });
  await decide(h, { ws, boardId: bd, from: user.id, to: mo, title: "Not mine" });
  assert.equal((await owner.post(`/api/decisions/${a}/read`, { read: true })).status, 200);
  const r = (await owner.get(`/api/workspaces/${ws}/boards?stats=1`)).json as { stats: Record<string, { waiting: number; waitingNew: number }> };
  assert.equal(r.stats[bd]?.waiting, 2);
  assert.equal(r.stats[bd]?.waitingNew, 1);
  await h.close();
});

test("create workspace: the dialog's colour is kept; a colour that isn't a hex is refused", async () => {
  const h = await harness();
  const { b: owner } = await setUp(h);
  const ok = await owner.post("/api/workspaces", { name: "Client team", color: "#0F766E" });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(ok.json.workspace.color, "#0F766E");
  const bad = await owner.post("/api/workspaces", { name: "Other team", color: "red" });
  assert.equal(bad.status, 400);
  // no colour: one is picked as before
  const none = await owner.post("/api/workspaces", { name: "Third team" });
  assert.equal(none.status, 201);
  assert.match(none.json.workspace.color, /^#[0-9A-Fa-f]{6}$/);
  await h.close();
});

test("search empty state on a board: firstList names the board's first open list, only on a board you can see", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const bd = await newBoard(owner, ws, "Payments");
  const full = (await owner.get(`/api/boards/${bd}`)).json as { lists: { id: string; name: string }[] };
  const first = full.lists[0]!;
  const s = (await owner.get(`/api/workspaces/${ws}/search?q=&board=${bd}`)).json as { firstList: string | null };
  assert.equal(s.firstList, first.name);
  // archived lists are skipped
  assert.equal((await owner.patch(`/api/lists/${first.id}`, { archived: true })).status, 200);
  assert.equal(((await owner.get(`/api/workspaces/${ws}/search?q=&board=${bd}`)).json as { firstList: string | null }).firstList, full.lists[1]?.name ?? null);
  // a private board someone else can't see names nothing for them
  const secret = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret", visibility: "private" })).json.board.id as string;
  const { b: mo } = await join(h, owner, ws, "mo@example.test", "Mo Patel");
  assert.equal(((await mo.get(`/api/workspaces/${ws}/search?q=&board=${secret}`)).json as { firstList: string | null }).firstList, null);
  assert.equal(((await owner.get(`/api/workspaces/${ws}/search?q=`)).json as { firstList: string | null }).firstList, null);
  await h.close();
});
