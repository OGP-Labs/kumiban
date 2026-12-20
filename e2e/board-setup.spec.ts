// SPDX-License-Identifier: FSL-1.1-MIT
// Board setup: the Agent workflow dialog
// (inferred mapping, list map, off switch, save, the activity line), New board's Start from cards, and List menu ›
// Move list left / right disabled at the ends with Undo.
import { expect, test } from "@playwright/test";
import { board, card, mcp, team, tokenAgent } from "./helpers.ts";

test("Agent workflow: inferred map, off switch, save, and the agent's move in the card activity", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const r = await owner.api.post(`/api/workspaces/${ws}/boards`, { name: "Flow", prefix: "FLW", template: "code_review" });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const lists = (await owner.api.get(`/api/boards/${r.json.board.id}`)).json.lists as { id: string; name: string }[];
  const k = await card(owner, lists.find((l) => l.name === "To Do Next")!.id, "Retry webhooks");
  // the agent starts the card, then checks its own work: two workflow moves
  const ag = await tokenAgent(owner, ws, "Claude Code · Flow");
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  await m.call("hello", { repo: "acme/flow", board_id: "FLW" });
  expect((await m.call("set_working", { card_id: k.ref })).out.workflow.to).toBe("Doing");
  expect((await m.call("set_working", { card_id: k.ref, stage: "self_review" })).out.workflow.to).toBe("AI Review");

  const page = await owner.page();
  await page.goto(`/app/b/FLW`);
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: /Agent workflow/ }).click();
  const dlg = page.getByRole("dialog", { name: "Agent workflow" });
  // the map: Doing, AI Review and PR Review outlined; Prod Review and Done dashed
  const map = dlg.getByRole("list", { name: "How cards move" });
  await expect(map.getByRole("listitem")).toHaveCount(7);
  await expect(map.locator(".wa")).toHaveText([/Doing/, /AI Review/, /PR Review/]);
  await expect(map.locator(".po")).toHaveText([/Prod Review/, /Done/]);
  await expect(dlg.getByText("Outlined: agents move cards into it. Dashed: people only.")).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Working: Doing" })).toBeVisible(); // the stage pickers are the custom Select (1.20.2)
  // the template stores its mapping, so it reads as saved; Use list names goes back to the guess
  await expect(dlg.getByText("Saved for this board.")).toBeVisible();
  await dlg.getByRole("button", { name: "Use list names" }).click();
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: /Agent workflow/ }).click();
  await expect(dlg.getByText("Guessed from the list names. Save to keep it even if lists are renamed.")).toBeVisible();
  // off switch: the pickers turn off, and saving says so
  await dlg.getByRole("switch", { name: /Move cards as agents work/ }).uncheck();
  await expect(dlg.getByRole("button", { name: /^Working: / })).toBeDisabled();
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Agent workflow is off.")).toBeVisible();
  await page.getByRole("button", { name: "Board menu" }).click();
  await expect(page.getByRole("menuitem", { name: /Agent workflow/ })).toContainText("Off");
  await page.keyboard.press("Escape");

  // the activity line on the card
  await page.goto(`/app/card/${k.ref}`);
  const show = page.getByRole("button", { name: "Show details" });
  if (await show.isVisible()) await show.click();
  await expect(page.getByText("moved this from Doing to AI Review (self-review, Agent workflow)")).toBeVisible();
  await expect(page.getByText("moved this from To Do Next to Doing (working, Agent workflow)")).toBeVisible();
});

test("New board: Start from cards show their lists as chips and replace the lists", async ({ browser }) => {
  const { owner } = await team(browser);
  const page = await owner.page();
  await page.goto(`/app`);
  await page.locator("button.btile.new").click();
  const dlg = page.getByRole("dialog", { name: "New board" });
  const pick = dlg.getByRole("radiogroup", { name: "Start from" });
  // 1.15.0: Simple flow is the default; Blank and Code review flow are choices
  await expect(pick.getByRole("radio", { name: /Simple flow/ })).toHaveAttribute("aria-checked", "true");
  await expect(dlg.getByRole("textbox", { name: "List 5" })).toHaveValue("Done");
  // 1.22.0 (SPEC §11m.5): Simple flow's hint as drawn
  await expect(dlg.getByText(/Agents work in In progress and move cards to Review; only people move them to Done\./)).toBeVisible();
  await pick.getByRole("radio", { name: /Code review flow/ }).click();
  await expect(dlg.getByRole("textbox", { name: "List 7" })).toHaveValue("Done");
  await expect(dlg.getByText(/only people move them to Prod Review and Done/)).toBeVisible();
  await pick.getByRole("radio", { name: /Blank/ }).click();
  await expect(dlg.getByRole("textbox", { name: "List 3" })).toHaveValue("Done");
  await expect(dlg.getByRole("textbox", { name: "List 4" })).toHaveCount(0);
  await expect(dlg.getByText("⌘/Ctrl+Enter creates it")).toBeVisible();
});

test("List menu: Move list left is disabled at the start; Move list right has Undo", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await board(owner, ws, "Shift lists", { prefix: "SHF" });
  const page = await owner.page();
  await page.goto(`/app/b/SHF`);
  const names = () => page.locator(".colm .colh h2.n").allInnerTexts();
  await expect.poll(names).toEqual(["To do", "Doing", "Done"]);
  await page.getByRole("button", { name: "List actions for To do" }).click();
  await expect(page.getByRole("menuitem", { name: "Move list left" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Move list right" }).click();
  await expect.poll(names).toEqual(["Doing", "To do", "Done"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(names).toEqual(["To do", "Doing", "Done"]);
  await page.reload();
  await expect.poll(names).toEqual(["To do", "Doing", "Done"]);
  await page.getByRole("button", { name: "List actions for Done" }).click();
  await expect(page.getByRole("menuitem", { name: "Move list right" })).toBeDisabled();
});
