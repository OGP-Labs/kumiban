// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2 design gaps: the ⋯ board menu on sidebar rows and Home tiles (SPEC §10 "Board menu everywhere"), the
// card's status line (SPEC "Agent working status"), and the card id prefix in Edit board.
import { expect, test } from "@playwright/test";
import { board, card, mcp, team, tokenAgent } from "./helpers.ts";

test("board ⋯ menu: keyboard reachable on a sidebar row, its dialogs open on the board; the tile's stars", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await board(owner, ws, "Payments", { prefix: "PAY" });
  const page = await owner.page();
  await page.goto("/app");
  const row = page.locator(".side .sboards li", { hasText: "Payments" });
  await row.getByRole("link").focus();
  await page.keyboard.press("Tab");
  const more = row.getByRole("button", { name: "Payments menu" });
  await expect(more).toBeFocused();
  await expect(more).toHaveCSS("opacity", "1"); // shown on focus
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Payments menu" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Open board", "Name, colour and visibility", "Members and visibility", "Labels", "Star", "Copy board", "Delete board"]);
  await expect(menu.getByRole("menuitem", { name: "Open board" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await menu.getByRole("menuitem", { name: "Members and visibility" }).click();
  await expect(page.getByRole("dialog", { name: "Share Payments" })).toBeVisible();
  await expect(page).toHaveURL(/\/b\/PAY(\?|$)/);

  await page.goto("/app");
  const tile = page.locator(".btw", { hasText: "Payments" }).first();
  await tile.hover();
  await tile.getByRole("button", { name: "Payments menu" }).click();
  await page.getByRole("menu", { name: "Payments menu" }).getByRole("menuitem", { name: "Star" }).click();
  await expect(page.locator(".side .sboards li", { hasText: "Payments" }).locator(".staron")).toHaveCount(1);
});

test("card status line: the working agent's note on the card face, full text in the tooltip", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const ag = await tokenAgent(owner, ws);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  expect((await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" })).error).toBeNull();
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  const face = page.locator(".card", { hasText: "Refund flow" });
  await expect(face.locator(".cfoot")).toHaveCount(0);
  expect((await m.call("set_working", { card_id: `PAY-${k.number}`, note: "Writing tests · 7 of 12 files" })).error).toBeNull();
  await expect(face.locator(".cfoot .st")).toHaveText("Writing tests · 7 of 12 files");
  await expect(face.locator(".cfoot .st")).toHaveAttribute("title", /: Writing tests · 7 of 12 files$/);
});

test("Edit board: the card id prefix, refused on the field when another board uses it", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await board(owner, ws, "Payments", { prefix: "PAY" });
  const mob = await board(owner, ws, "Mobile", { prefix: "MOB" });
  const page = await owner.page();
  await page.goto(`/app/b/${mob.prefix}`);
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Name, colour and visibility" }).click();
  const dlg = page.getByRole("dialog", { name: "Edit board" });
  const prefix = dlg.getByLabel("Card id prefix");
  await expect(prefix).toHaveValue("MOB");
  await prefix.fill("pay");
  await expect(prefix).toHaveValue("PAY");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByRole("alert")).toHaveText("Another board in this workspace uses PAY. Pick another prefix.");
  await prefix.fill("APP");
  await expect(dlg.getByText("Cards will be APP-1, APP-2…")).toBeVisible();
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page).toHaveURL(/\/b\/APP(\?|$)/);
});
