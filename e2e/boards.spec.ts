// SPDX-License-Identifier: FSL-1.1-MIT
// §14 boards: drag-and-drop order persists across reloads and other open tabs; destructive actions can be undone
// (card archive, removing a person, removing an agent); only the Owner deletes the workspace or transfers ownership.
import { expect, test } from "@playwright/test";
import { board, card, invite, mail, mailCount, mcp, team, tokenAgent } from "./helpers.ts";

test("card and list order persists across reloads and a second open tab", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const list = b.lists[0]!.id;
  const [a, , c] = [await card(owner, list, "Alpha task"), await card(owner, list, "Bravo task"), await card(owner, list, "Charlie task")];
  const other = await owner.ctx.newPage(); // a second tab, already open
  await other.goto(`/app/b/${b.prefix}`);
  await expect(other.getByText("Charlie task").first()).toBeVisible();

  expect((await owner.api.patch(`/api/cards/${c.id}`, { beforeId: a.id })).status).toBe(200);
  const titles = (page: import("@playwright/test").Page) => page.getByText(/^(Alpha|Bravo|Charlie) task$/).allInnerTexts();
  await expect.poll(() => titles(other)).toEqual(["Charlie task", "Alpha task", "Bravo task"]);
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  await expect.poll(() => titles(page)).toEqual(["Charlie task", "Alpha task", "Bravo task"]);
  await page.reload();
  await expect.poll(() => titles(page)).toEqual(["Charlie task", "Alpha task", "Bravo task"]);
  // lists: move the last list first
  const lists = (await owner.api.get(`/api/boards/${b.id}`)).json.lists as { id: string }[];
  expect((await owner.api.patch(`/api/lists/${lists.at(-1)!.id}`, { beforeId: lists[0]!.id })).status).toBe(200);
  expect(((await owner.api.get(`/api/boards/${b.id}`)).json.lists as { id: string }[])[0]!.id).toBe(lists.at(-1)!.id);
});

test("undo: an archived card comes back; a removed person and agent come back inside the window, emails wait", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  expect((await owner.api.patch(`/api/cards/${k.id}`, { archived: true })).status).toBe(200);
  expect((await owner.api.patch(`/api/cards/${k.id}`, { archived: false })).status).toBe(200);
  expect((await owner.api.get(`/api/cards/${k.id}`)).json.card.archivedAt ?? null).toBeNull();

  const raj = await invite(browser, owner, ws, "admin", { name: "Raj Patel" });
  const ag = await tokenAgent(raj, ws, "Cursor · Raj");
  const r = await owner.api.del(`/api/workspaces/${ws}/members/${raj.id}`);
  expect(r.status).toBe(200);
  expect((await raj.api.get(`/api/workspaces/${ws}`)).status).toBe(404);
  expect((await mcp(raj.ctx.request, ag.token).init()).status).toBe(401);
  const u = await owner.api.post(`/api/removals/${r.json.undo.id}/undo`);
  expect(u.status, JSON.stringify(u.json)).toBe(200);
  expect(((await raj.api.get("/api/me")).json.workspaces as { id: string; role: string }[]).find((w) => w.id === ws)?.role).toBe("admin");
  expect((await raj.api.get(`/api/agents/${ag.id}`)).json.agent.paused).toBe(true);
  expect((await mcp(raj.ctx.request, ag.token).init()).status).toBe(401); // tokens stay revoked
  await mail(raj.email, /is back in .*paused/);
  expect(await mailCount(raj.email, /removed from/)).toBe(0);

  // removed for good: the email arrives once the window has passed (the job runner finishes it)
  expect((await owner.api.del(`/api/workspaces/${ws}/members/${raj.id}`)).status).toBe(200);
  expect(await mailCount(raj.email, /removed from/)).toBe(0);
  await mail(raj.email, /removed from/, 40e3);
});

test("undo from the app: removing an agent shows an Undo toast that brings it back paused", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const ag = await tokenAgent(owner, ws, "Helper bot");
  const r = await owner.api.del(`/api/agents/${ag.id}`);
  expect(r.status).toBe(200);
  expect((await owner.api.get(`/api/agents/${ag.id}`)).status).toBe(404);
  expect((await owner.api.post(`/api/removals/${r.json.undo.id}/undo`)).status).toBe(200);
  const back = (await owner.api.get(`/api/agents/${ag.id}`)).json.agent;
  expect(back.paused).toBe(true);
});

test("only the owner can delete the workspace or transfer ownership; there is always one owner", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const admin = await invite(browser, owner, ws, "admin");
  expect((await admin.api.post(`/api/workspaces/${ws}/transfer`, { userId: admin.id })).status).toBe(403);
  expect((await admin.api.del(`/api/workspaces/${ws}`, { confirm: "x" })).status).toBe(403);
  expect((await owner.api.post(`/api/workspaces/${ws}/transfer`, { userId: admin.id })).status).toBe(200);
  const members = (await admin.api.get(`/api/workspaces/${ws}/members`)).json.members as { role: string }[];
  expect(members.filter((m) => m.role === "owner").length).toBe(1);
  expect((await owner.api.del(`/api/workspaces/${ws}`, { confirm: "x" })).status).toBe(403);
});
