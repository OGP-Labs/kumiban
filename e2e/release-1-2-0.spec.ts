// SPDX-License-Identifier: FSL-1.1-MIT
// Release 1.2.0: dragging a list over a list that has cards, Enter in Edit first's list inputs, and the
// short addresses with redirects from the old uuid ones.
import { expect, test } from "@playwright/test";
import { board, card, mcp, team, tokenAgent } from "./helpers.ts";

test("lists: drag a list onto a list full of cards, and Move list left from the list menu", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Drag lists", { prefix: "DRG" });
  for (const t of ["One", "Two", "Three"]) await card(owner, b.lists[0]!.id, `${t} task`);
  const page = await owner.page();
  await page.goto(`/app/b/DRG`);
  const names = () => page.locator(".colm .colh h2.n").allInnerTexts();
  await expect.poll(names).toEqual(["To do", "Doing", "Done"]);
  // drop "Done" onto the middle of "To do", which is full of cards: the list moves (it used to snap back)
  const from = page.locator(".colh h2.n", { hasText: /^Done$/ }), to = page.getByText("Two task");
  const a = (await from.boundingBox())!, z = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 - 20, a.y + a.height / 2, { steps: 4 });
  await page.mouse.move(z.x + 10, z.y + z.height / 2, { steps: 20 });
  // 1.2.3, as the prototype: a lifted copy follows the pointer and the list itself stays as one dashed gap
  await expect(page.locator(".colm.lghost")).toBeVisible();
  await expect(page.locator(".colm.ph")).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(names).toEqual(["Done", "To do", "Doing"]);
  await expect(page.locator(".colm.lghost, .colm.ph")).toHaveCount(0);
  await page.reload();
  await expect.poll(names).toEqual(["Done", "To do", "Doing"]);
  // List menu › Move list right
  await page.getByRole("button", { name: "List actions for Done" }).click();
  await page.getByRole("menuitem", { name: "Move list right" }).click();
  await expect.poll(names).toEqual(["To do", "Done", "Doing"]);
});

test("Edit first: Enter in a list adds a list after it and keeps the dialog open; Ctrl+Enter creates", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const ag = await tokenAgent(owner, ws, "Claude Code · Enter");
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  const r = await m.call("propose_board", { name: "Enter test", repo: "northwind/enter-e2e", lists: ["Backlog", "Done"] });
  expect(r.out.status).toBe("pending");
  const page = await owner.page();
  await page.goto(`/app/chat/${ag.slug}`);
  await page.getByRole("group", { name: "Board proposal from Claude Code · Enter" }).getByRole("button", { name: "Edit first" }).click();
  const dlg = page.getByRole("dialog", { name: "New board" });
  await dlg.getByLabel("List 1", { exact: true }).press("Enter");
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel("List 2", { exact: true })).toBeFocused();
  await expect(dlg.getByLabel("List 2", { exact: true })).toHaveValue("");
  await dlg.getByLabel("List 2", { exact: true }).fill("Doing");
  await dlg.getByLabel("Board name", { exact: true }).press("Enter"); // Enter in the name does nothing
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Move Doing up" }).click();
  await expect(dlg.getByLabel("List 1", { exact: true })).toHaveValue("Doing");
  await dlg.getByLabel("List 1", { exact: true }).press("Control+Enter");
  await expect(dlg).toBeHidden();
  const g = await m.call("get_decision", { decision_id: r.out.proposal_id });
  expect(g.out.answer).toBe("created");
});

test("short addresses: /app/b/PREFIX/slug, D-n and agent slugs; a uuid is not found (1.3.2)", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Short Links", { prefix: "SHL" });
  const ag = await tokenAgent(owner, ws, "Claude Code · Short");
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  await m.call("hello", { repo: "northwind/short-e2e", board_id: "SHL" });
  const d = await m.call("ask_person", { board_id: "SHL", question: "Short or long?", wait_seconds: 0 });
  expect(d.out.ref).toMatch(/^D-\d+$/);
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+\/b\/SHL$/);
  await page.goto(`/app/decisions/${d.out.ref}`);
  await expect(page).toHaveURL(new RegExp(`/w/[a-z0-9-]+/decisions/${d.out.ref}$`));
  await expect(page.getByText("Short or long?").first()).toBeVisible();
  await page.goto(`/app/agents/${ag.slug}`);
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+\/agents\/claude-code-short$/);
  // 1.3.2: web addresses never carry a uuid; the old forms are not found
  for (const old of [`/app/boards/${b.id}`, `/app/decisions/${d.out.decision_id}`, `/app/agents/${ag.id}`]) {
    await page.goto(old);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  }
  await page.goto(`/app/b/SHL/anything`);
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+\/b\/SHL$/);
});

test("lists (1.2.2): grab a list by its empty space, and a drag that starts on the name doesn't open rename", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Grab lists", { prefix: "GRB" });
  await card(owner, b.lists[0]!.id, "Only task");
  const page = await owner.page();
  await page.goto(`/app/b/GRB`);
  const names = () => page.locator(".colm .colh h2.n").allInnerTexts();
  await expect.poll(names).toEqual(["To do", "Doing", "Done"]);
  const drag = async (fromX: number, fromY: number, toX: number, toY: number) => {
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(fromX + 12, fromY, { steps: 3 });
    await page.mouse.move(toX, toY, { steps: 20 });
    await page.mouse.up();
  };
  // "Done" by the list's own padding (its left edge, half way down; not the header, a card or "+ Add a card"), onto "To do"
  const done = (await page.locator(".colm", { has: page.locator("h2.n", { hasText: /^Done$/ }) }).boundingBox())!;
  const todo = (await page.locator(".colm", { has: page.locator("h2.n", { hasText: /^To do$/ }) }).boundingBox())!;
  await drag(done.x + 3, done.y + done.height / 2, todo.x + 20, todo.y + 60);
  await expect.poll(names).toEqual(["Done", "To do", "Doing"]);
  // "Doing" by its name onto "To do": it moves, and letting go doesn't open rename
  const n = (await page.locator(".colh h2.n", { hasText: /^Doing$/ }).boundingBox())!;
  const t2 = (await page.locator(".colm", { has: page.locator("h2.n", { hasText: /^To do$/ }) }).boundingBox())!;
  await drag(n.x + 10, n.y + n.height / 2, t2.x + 20, n.y + n.height / 2);
  await expect.poll(names).toEqual(["Done", "Doing", "To do"]);
  await expect(page.getByRole("textbox", { name: "List name", exact: true })).toHaveCount(0); // exact: the board always has a "New list name" field
});
