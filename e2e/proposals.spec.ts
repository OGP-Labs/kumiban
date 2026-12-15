// SPDX-License-Identifier: FSL-1.1-MIT
// §11d item 30: an agent proposes a board; its owner answers on the card in their chat with it. Create board, Edit
// first (the pre-filled New board dialog) and Decline with a reason; the bell opens the chat.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { mcp, team, tokenAgent } from "./helpers.ts";

async function setup(browser: Parameters<typeof team>[0], name: string, repo: string) {
  const { owner, ws } = await team(browser);
  const ag = await tokenAgent(owner, ws, "Claude Code · Ana");
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  const r = await m.call("propose_board", { name, repo, lists: ["Backlog", "Doing", "Done"], reason: `No board is linked to ${repo} yet.` });
  expect(r.error).toBeNull();
  expect(r.out.status).toBe("pending");
  const page = await owner.page();
  return { owner, ws, ag, m, page, id: r.out.proposal_id as string };
}
const cardIn = (page: Page) => page.getByRole("group", { name: "Board proposal from Claude Code · Ana" });

test("board proposal: Create board from the chat card; the bell opens the chat", async ({ browser }) => {
  const s = await setup(browser, "Northwind API", "northwind/api-e2e-create");
  await s.page.goto("/app");
  await s.page.getByRole("button", { name: /Notifications/ }).first().click();
  await s.page.getByText("Claude Code · Ana proposes a new board: Northwind API").click();
  const c = cardIn(s.page);
  await expect(c).toBeVisible();
  await expect(c.getByText("Board proposal")).toBeVisible();
  await expect(c.getByText("NA-1, NA-2…")).toBeVisible();
  await expect(c.getByText("“No board is linked to northwind/api-e2e-create yet.”")).toBeVisible();
  await expect(c.getByText(/Only you can answer this\. It expires in 7 days and Claude Code · Ana is told\./)).toBeVisible();
  await c.getByRole("button", { name: "Create board" }).click();
  await expect(c.getByText(/You created/)).toBeVisible();
  await expect(s.page.getByText("Claude Code · Ana was told: Northwind API is ready. It carries on there.")).toBeVisible();
  const g = await s.m.call("get_decision", { decision_id: s.id });
  expect([g.out.status, g.out.answer, g.out.edited]).toEqual(["resolved", "created", false]);
});

test("board proposal: Edit first opens a pre-filled New board dialog; its Create board answers it", async ({ browser }) => {
  const s = await setup(browser, "Mobile app", "northwind/mobile-e2e-edit");
  await s.page.goto(`/app/chat/${s.ag.slug}`);
  const c = cardIn(s.page);
  await c.getByRole("button", { name: "Edit first" }).click();
  const dlg = s.page.getByRole("dialog", { name: "New board" });
  await expect(dlg.getByLabel("Name")).toHaveValue("Mobile app");
  await expect(dlg.getByLabel("Card id prefix")).toHaveValue("MA");
  await expect(dlg.getByLabel("List 1")).toHaveValue("Backlog");
  await dlg.getByLabel("Name").fill("Mobile v3");
  await dlg.getByLabel("Card id prefix").fill("MOB");
  await dlg.getByRole("radio", { name: "Private" }).click();
  await dlg.getByRole("button", { name: "Create board" }).click();
  await expect(dlg).toBeHidden();
  await expect(c.getByText(/after editing it/)).toBeVisible();
  const g = await s.m.call("get_decision", { decision_id: s.id });
  expect([g.out.answer, g.out.prefix, g.out.edited]).toEqual(["created", "MOB", true]);
});

test("board proposal: Decline with a reason tells the agent", async ({ browser }) => {
  const s = await setup(browser, "Payments", "northwind/payments-e2e-decline");
  await s.page.goto(`/app/chat/${s.ag.slug}`);
  const c = cardIn(s.page);
  await c.getByRole("button", { name: "Decline" }).click();
  await c.getByLabel("Tell Claude Code · Ana why (optional)").fill("Use the Payments v2 board");
  await c.getByRole("button", { name: "Decline" }).click();
  await expect(c.getByText("You declined it: “Use the Payments v2 board”. Claude Code · Ana was told.")).toBeVisible();
  const g = await s.m.call("get_decision", { decision_id: s.id });
  expect([g.out.answer, g.out.note]).toEqual(["declined", "Use the Payments v2 board"]);
});
