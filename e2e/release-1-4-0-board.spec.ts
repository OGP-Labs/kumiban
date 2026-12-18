// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0 board: the decision chip opens the decision; My cards (Q) counts a decision waiting on you; Space only
// assigns; the key toasts; the session pill; the inline WIP limit; the board menu order.
import { expect, test } from "@playwright/test";
import { card, mcp, team, tokenAgent } from "./helpers.ts";

test("board: decision chip, Q / Space / X toasts, session pill, WIP limit, board menu", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const r = await owner.api.post(`/api/workspaces/${ws}/boards`, { name: "Keys", prefix: "KEY", template: "blank" });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const lists = (await owner.api.get(`/api/boards/${r.json.board.id}`)).json.lists as { id: string; name: string }[];
  const asked = await card(owner, lists[0]!.id, "Pick a refund window");
  const plain = await card(owner, lists[0]!.id, "Nobody owns this");
  await owner.api.patch(`/api/cards/${asked.id}`, { ownerId: null });
  await owner.api.patch(`/api/cards/${plain.id}`, { ownerId: null });
  const ag = await tokenAgent(owner, ws, "Claude Code · Keys");
  await owner.api.put(`/api/cards/${asked.id}/agents/${ag.id}`);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  await m.call("hello", { repo: "acme/keys", board_id: "KEY" });
  const q = await m.call("ask_person", { card_id: asked.ref, question: "Which refund window?", to: owner.name, wait_seconds: 0 });
  expect(q.error).toBeNull();

  const page = await owner.page();
  await page.goto(`/app/b/KEY`);
  const chip = page.locator(".card .b-dec").first();
  await expect(chip).toHaveAttribute("title", "Decision waiting on you: Which refund window?");

  // Q: the card with a decision waiting on me shows even though I don't own it; the other one hides
  await page.locator(".colm").first().hover();
  await page.keyboard.press("q");
  await expect(page.getByText("Showing my cards")).toBeVisible();
  await expect(page.locator(".card", { hasText: "Pick a refund window" })).toBeVisible();
  await expect(page.locator(".card", { hasText: "Nobody owns this" })).toBeHidden();
  await page.keyboard.press("x");
  await expect(page.getByText("Filters cleared")).toBeVisible();
  // one toast at a time (prototype components/toasts.js): the new one replaced "Showing my cards"
  await expect(page.locator(".toast")).toHaveCount(1);
  await expect(page.getByText("Showing my cards")).toHaveCount(0);

  // Space assigns, twice says so and keeps the owner; a failed save rolls back without "You own"
  await page.locator(".card", { hasText: "Nobody owns this" }).hover();
  await page.route(`**/api/cards/${plain.id}`, (rt) => (rt.request().method() === "PATCH" ? rt.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Server down" }) }) : rt.fallback()));
  await page.keyboard.press(" ");
  await expect(page.getByText(/Couldn’t save that/)).toBeVisible();
  await expect(page.getByText(`You own ${plain.ref}`)).toHaveCount(0);
  await page.unroute(`**/api/cards/${plain.id}`);
  await page.keyboard.press(" ");
  await expect(page.getByText(`You own ${plain.ref}`)).toBeVisible();
  await page.keyboard.press(" ");
  await expect(page.getByText(`You already own ${plain.ref}`)).toBeVisible();
  expect((await owner.api.get(`/api/cards/${plain.id}`)).json.card.ownerId).toBe(owner.id);

  // the session pill and its popover
  await page.locator(".bwork").click();
  const pop = page.getByRole("dialog", { name: "Agent sessions on Keys" });
  await expect(pop.getByText("1 session")).toBeVisible();
  await expect(pop.getByText(/Claude Code · Keys · Keys/)).toBeVisible();
  await page.keyboard.press("Escape");

  // List actions › WIP limit is an inline field
  await page.getByRole("button", { name: `List actions for ${lists[0]!.name}` }).click();
  const wip = page.getByRole("spinbutton", { name: "WIP limit" });
  await expect(wip).toHaveAttribute("placeholder", "none");
  await wip.fill("3");
  await wip.press("Enter");
  await expect(page.locator(".colm").first().locator(".colh .c")).toHaveText("2/3");
  await page.keyboard.press("Escape");

  // board menu order
  await page.getByRole("button", { name: "Board menu" }).click();
  const names = await page.getByRole("menu", { name: "Board menu" }).getByRole("menuitem").allInnerTexts();
  const at = (n: string) => names.findIndex((x) => x.startsWith(n));
  expect(at("Archived items")).toBeLessThan(at("Labels"));
  expect(at("Members and visibility")).toBeLessThan(at("Linked repository"));
  expect(at("Linked repository")).toBeLessThan(at("Agent workflow"));
  expect(at("Agent workflow")).toBeLessThan(at("Agent memory"));
  await page.keyboard.press("Escape");

  // the chip opens the decision, not the card
  await chip.click();
  await expect(page).toHaveURL(/\/decisions\/D-\d+/);
});

test("Linked repository dialog and New board follow the prototype's copy and order", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const r = await owner.api.post(`/api/workspaces/${ws}/boards`, { name: "Repo", prefix: "REP", template: "blank" });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const page = await owner.page();
  await page.goto(`/app/b/REP`);
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: /Linked repository/ }).click();
  const dlg = page.getByRole("dialog", { name: "Linked repository" });
  await expect(dlg.getByText("Agent sessions running in this repository show as working on")).toBeVisible();
  await expect(dlg.getByText("None yet. Repositories appear here once an agent works in one. You can type one.")).toBeVisible();
  await expect(dlg.getByText("(optional)")).toBeVisible();
  await dlg.getByRole("combobox").fill("not a repo");
  await expect(dlg.getByText("Type it as owner/name, like northwind/payments.")).toBeVisible();
  await expect(dlg.getByText("Agent sessions in this repository show on the board")).toBeHidden();
  await dlg.getByRole("combobox").fill("acme/repo");
  await dlg.getByRole("combobox").press("Enter"); // the open list sits over Save, as in the prototype
  await expect(page.getByText("Repo is linked to acme/repo")).toBeVisible();
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: /Linked repository/ }).click();
  await dlg.getByRole("combobox").press("Escape"); // the field takes the focus and opens its list, as in the prototype
  await dlg.getByRole("button", { name: "Unlink" }).click();
  await expect(page.getByText("acme/repo unlinked. Sessions there no longer show on Repo.")).toBeVisible();

  // Edit board: without GitHub, the line pointing to Settings › GitHub
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Name, colour and visibility" }).click();
  await expect(page.getByText("Connect GitHub in Settings › GitHub to link a repository to this board.")).toBeVisible();
  await page.keyboard.press("Escape");

  // Archived cards · <board>, and the prototype's empty line
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: /Archived items/ }).click();
  const ar = page.getByRole("dialog", { name: "Archived cards · Repo" });
  await expect(ar.getByText("No archived cards on this board.")).toBeVisible();
  await expect(ar.getByRole("tablist")).toHaveCount(0);
});

// 1.4.0 close-out: the board's destructive confirms are the shared alert confirm (prototype dialogs.js confirmModal)
test("board confirms: delete list and delete board use the alert confirm", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const r = await owner.api.post(`/api/workspaces/${ws}/boards`, { name: "Confirms", prefix: "CFM", template: "blank" });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const lists = (await owner.api.get(`/api/boards/${r.json.board.id}`)).json.lists as { id: string; name: string }[];
  await card(owner, lists[0]!.id, "Keeps going");
  const page = await owner.page();
  await page.goto(`/app/b/CFM`);

  // a list with cards: the same box asks what happens to them
  await page.getByRole("button", { name: `List actions for ${lists[0]!.name}` }).click();
  await page.getByRole("menuitem", { name: "Delete list" }).click();
  const withCards = page.getByRole("alertdialog", { name: `Delete “${lists[0]!.name}”?` });
  await expect(withCards.locator(".cft")).toHaveText(`Delete “${lists[0]!.name}”?`);
  await expect(withCards.getByRole("radiogroup", { name: "What happens to its cards" })).toBeVisible();
  await expect(withCards.getByRole("button", { name: "Move 1 card and delete" })).toBeFocused();
  await withCards.getByRole("button", { name: "Cancel" }).click();
  await expect(withCards).toHaveCount(0);

  // an empty list: the plain confirm
  const empty = lists[lists.length - 1]!;
  await page.getByRole("button", { name: `List actions for ${empty.name}` }).click();
  await page.getByRole("menuitem", { name: "Delete list" }).click();
  const plain = page.getByRole("alertdialog", { name: `Delete “${empty.name}”?` });
  await expect(plain.locator(".sub")).toHaveText("The list is empty.");
  await plain.getByRole("button", { name: "Delete list" }).click();
  await expect(page.getByRole("button", { name: `List actions for ${empty.name}` })).toHaveCount(0);

  // Board menu › Delete board
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menu", { name: "Board menu" }).getByRole("menuitem", { name: "Delete board" }).click();
  const del = page.getByRole("alertdialog", { name: "Delete “Confirms”?" });
  await expect(del.locator(".sub")).toHaveText("This deletes the board, its 1 card, their decisions and the board channel.");
  await expect(del.getByRole("button", { name: "Delete board" })).toBeVisible();
  await del.getByRole("button", { name: "Cancel" }).click();
  await expect(del).toHaveCount(0);
});
