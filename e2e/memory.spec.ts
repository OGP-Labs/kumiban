// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §6.2d): Agents › Memory. Add an entry, turn it off, filter by board (and the
// board menu's "Agent memory · N"), and answer a memory proposal from the agent's main chat.
import { expect, test } from "@playwright/test";
import { board, mcp, team, tokenAgent } from "./helpers.ts";

test("memory: add an entry, turn it off, filter by board from the board menu", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments");
  const page = await owner.page();
  await page.goto("/app/agents");
  await page.getByRole("tab", { name: "Memory" }).click();
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+\/agents\/memory/);
  await expect(page.getByText("Nothing here yet")).toBeVisible();

  // a workspace entry
  await page.getByRole("button", { name: "Add an entry" }).first().click();
  let dlg = page.getByRole("dialog", { name: "Add to memory" });
  await dlg.getByLabel("Title").fill("Card steps go on the checklist");
  await dlg.getByLabel("Why").fill("People follow progress there.");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg).toBeHidden();
  const list = page.getByRole("list", { name: "Memory entries" });
  await expect(list.getByText("Card steps go on the checklist")).toBeVisible();
  await expect(list.getByText(/Whole workspace · added by/)).toBeVisible();

  // a board entry, typed as a Fact
  await page.getByRole("button", { name: "Add an entry" }).first().click();
  dlg = page.getByRole("dialog", { name: "Add to memory" });
  await dlg.getByLabel("Title").fill("Prices stay unset until sales says");
  await dlg.getByRole("button", { name: "Type" }).click();
  // 1.24.1: the list sits in the top layer, so the dialog's edge doesn't cut it: all six types show without scrolling
  const types = page.getByRole("listbox", { name: "Type" });
  await expect(page.getByRole("option", { name: "Preference" })).toBeInViewport({ ratio: 1 });
  expect(await types.evaluate((ul) => { const m = ul.parentElement!; return { open: m.matches(":popover-open"), scrolls: m.scrollHeight > m.clientHeight }; })).toEqual({ open: true, scrolls: false });
  await page.keyboard.press("Escape");
  await expect(types).toBeHidden();
  await expect(dlg).toBeVisible(); // Escape closed the list, not the dialog
  await dlg.getByRole("button", { name: "Type" }).click();
  await page.getByRole("option", { name: "Fact" }).click();
  await dlg.getByRole("button", { name: "For" }).click();
  await page.getByRole("option", { name: "Payments" }).click();
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg).toBeHidden();
  await expect(list.getByText("Prices stay unset until sales says")).toBeVisible();

  // turn the workspace one off
  const sw = page.getByRole("switch", { name: /Card steps go on the checklist/ });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(page.getByText("Off: agents stop seeing it now")).toBeVisible();
  await expect(list.getByText(/Off: agents don’t see it/)).toBeVisible();
  const r = await owner.api.get(`/api/workspaces/${ws}/memory`);
  expect(r.json.memories.find((m: { title: string }) => m.title === "Card steps go on the checklist").on).toBe(false);

  // filter chips
  await page.getByRole("button", { name: "Whole workspace", exact: true }).click();
  await expect(list.getByText("Card steps go on the checklist")).toBeVisible();
  await expect(list.getByText("Prices stay unset until sales says")).toBeHidden();

  // Board menu › Agent memory · 1 opens the tab filtered to the board
  await page.goto(`/app/b/${b.prefix}`);
  await page.getByRole("button", { name: "Board menu" }).click();
  const item = page.getByRole("menuitem", { name: /Agent memory/ });
  await expect(item).toContainText("1");
  await item.click();
  await expect(page).toHaveURL(new RegExp(`/w/[a-z0-9-]+/agents/memory\\?show=${b.id}`));
  await expect(page.getByRole("button", { name: "Payments", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(list.getByText("Prices stay unset until sales says")).toBeVisible();
  await expect(list.getByText("Card steps go on the checklist")).toBeHidden();
});

test("memory proposal: Add to memory from the agent's main chat", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const ag = await tokenAgent(owner, ws, "Claude Code · Ana");
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  const p = await m.call("propose_memory", { title: "Write like a person", type: "convention", why: "Comments are read by the whole team.", scope: "workspace" });
  expect(p.error).toBeNull();
  const page = await owner.page();
  await page.goto(`/app/chat/${ag.slug}`);
  const c = page.getByRole("group", { name: "Memory proposal from Claude Code · Ana" });
  await expect(c).toBeVisible();
  await expect(c.getByText("Memory proposal")).toBeVisible();
  await expect(c.getByText("Write like a person")).toBeVisible();
  await expect(c.getByText("Convention")).toBeVisible();
  await c.getByRole("button", { name: "Add to memory" }).click();
  await expect(c.getByText(/Added to memory\. Agents on Whole workspace have it now; new sessions get it when they start\./)).toBeVisible();
  const r = await owner.api.get(`/api/workspaces/${ws}/memory`);
  const e = r.json.memories.find((x: { title: string }) => x.title === "Write like a person");
  expect([e?.type, e?.author.type, e?.on]).toEqual(["convention", "agent", true]);
  await page.goto("/app/agents/memory");
  await expect(page.getByText(/proposed by Claude Code · Ana, approved/)).toBeVisible();
});

test("1.4.0: the Memory tab lists waiting proposals as compact rows with Add", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const ag = await tokenAgent(owner, ws, "Claude Code · Ana");
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  expect((await m.call("propose_memory", { title: "Link the pull request", type: "rule", why: "Reviewers start from the card.", scope: "workspace" })).error).toBeNull();
  const page = await owner.page();
  await page.goto("/app/agents/memory");
  const box = page.getByRole("region", { name: "Waiting for an answer" });
  await expect(box.getByText("1 proposal waiting")).toBeVisible();
  await expect(box.getByText(/Whole workspace · proposed by Claude Code · Ana/)).toBeVisible();
  await box.getByRole("button", { name: "Add", exact: true }).click();
  await expect(box).toBeHidden();
  await expect(page.getByText("Link the pull request")).toBeVisible();
});
