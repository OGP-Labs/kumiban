// SPDX-License-Identifier: FSL-1.1-MIT
// §14 permissions: a Guest added to one board sees only that board everywhere; a private board is invisible to
// non-members, Admins and their agents included; an agent whose owner loses board access is cut off at once.
import { expect, test } from "@playwright/test";
import { board, card, invite, mcp, team, tokenAgent } from "./helpers.ts";

test("a guest on one board sees only that board everywhere (API and app)", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const open = await board(owner, ws, "Roadmap", { prefix: "MAP" });
  const shared = await board(owner, ws, "Launch", { prefix: "LCH" });
  await card(owner, open.lists[0]!.id, "Hidden roadmap item");
  await card(owner, shared.lists[0]!.id, "Shared launch item");
  const guest = await invite(browser, owner, ws, "guest", { boardId: shared.id });

  const boards = (await guest.api.get(`/api/workspaces/${ws}/boards`)).json.boards as { id: string }[];
  expect(boards.map((b) => b.id)).toEqual([shared.id]);
  expect((await guest.api.get(`/api/boards/${open.id}`)).status).toBe(404);
  const found = JSON.stringify((await guest.api.get(`/api/workspaces/${ws}/search?q=item`)).json);
  expect(found).toContain("Shared launch item");
  expect(found).not.toContain("Hidden roadmap item");
  expect(JSON.stringify((await guest.api.get(`/api/workspaces/${ws}/home`)).json)).not.toContain("Roadmap");
  expect((await guest.api.get(`/api/workspaces/${ws}/decisions`)).status).toBe(200);
  expect((await guest.api.get(`/api/workspaces/${ws}/agents`)).json.agents).toEqual([]);

  const page = await guest.page();
  await page.goto(`/app/b/${shared.prefix}`);
  await expect(page.getByText("Shared launch item").first()).toBeVisible();
  await expect(page.getByText("Roadmap", { exact: true })).toHaveCount(0);
});

test("a private board is invisible to an admin and the admin's agent; losing access cuts an agent off", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const secret = await board(owner, ws, "Secret plans", { visibility: "private", prefix: "SEC" });
  const k = await card(owner, secret.lists[0]!.id, "Pricing change");
  const admin = await invite(browser, owner, ws, "admin");
  expect((await admin.api.get(`/api/boards/${secret.id}`)).status).toBe(404);
  expect(JSON.stringify((await admin.api.get(`/api/workspaces/${ws}/search?q=Pricing`)).json)).not.toContain("Pricing change");
  const ag = await tokenAgent(admin, ws, "Cursor · Admin");
  const m = mcp(admin.ctx.request, ag.token);
  await m.init();
  expect((await m.call("get_card", { card_id: `SEC-${k.number}` })).error).not.toBeNull();

  // a member on the private board connects an agent; removing them from the board cuts the agent off immediately
  const lee = await invite(browser, owner, ws, "member");
  expect((await owner.api.put(`/api/boards/${secret.id}/members/${lee.id}`)).status).toBe(200);
  const la = await tokenAgent(lee, ws, "Claude Code · Lee");
  const lm = mcp(lee.ctx.request, la.token);
  await lm.init();
  expect((await lm.call("get_card", { card_id: `SEC-${k.number}` })).error).toBeNull();
  expect((await owner.api.del(`/api/boards/${secret.id}/members/${lee.id}`)).status).toBe(200);
  expect((await lm.call("get_card", { card_id: `SEC-${k.number}` })).error).not.toBeNull();
});
