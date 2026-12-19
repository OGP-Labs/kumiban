// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.2: Copy card in the card dialog opens the copy with a "<ref> created" toast shown above the dialog, the copy
// shows once right after the original; card ids in a comment and a description link to the card.
import { expect, test } from "@playwright/test";
import { board, card, team } from "./helpers.ts";

test("Copy card opens the copy, toasts above the dialog, and shows the copy once after the original", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  await card(owner, b.lists[0]!.id, "Invoices");
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}?card=${k.ref}`);
  const dlg = page.getByRole("dialog", { name: `${k.ref} Refund flow` });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Card actions" }).click();
  await dlg.getByRole("menuitem", { name: "Copy card" }).click();
  const copy = page.getByRole("dialog", { name: /Refund flow \(copy\)$/ });
  await expect(copy).toBeVisible();
  await expect(page).toHaveURL(/[?&]card=PAY-\d+/);
  expect(new URL(page.url()).searchParams.get("card")).not.toBe(k.ref);
  const ref = new URL(page.url()).searchParams.get("card")!;
  const toast = page.locator(".toast", { hasText: `${ref} created` });
  await expect(toast).toBeVisible();
  // on top: the point in the middle of the toast hits the toast, not the dialog's backdrop
  expect(await toast.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".card .ctitle")).toHaveText(["Refund flow", "Refund flow (copy)", "Invoices"]);
});

test("card ids link to the card in a comment and a description; unknown prefixes and code stay text", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const other = await card(owner, b.lists[0]!.id, "Invoices");
  expect((await owner.api.patch(`/api/cards/${k.id}`, { description: `Blocked by ${other.ref}, not \`${other.ref}\`.` })).status).toBe(200);
  expect((await owner.api.post(`/api/cards/${k.id}/comments`, { body: `check ${other.ref} and ENG-5` })).status).toBe(201);
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}?card=${k.ref}`);
  const dlg = page.getByRole("dialog", { name: `${k.ref} Refund flow` });
  await expect(dlg.locator(".descv a[data-ref]")).toHaveCount(1);
  await expect(dlg.locator(".descv code")).toHaveText(other.ref);
  const link = dlg.locator(".bubble a[data-ref]");
  await expect(link).toHaveText(other.ref);
  await expect(link).toHaveAttribute("href", new RegExp(`/card/${other.ref}$`));
  await expect(dlg.locator(".bubble")).toContainText("ENG-5");
  await expect(dlg.locator(".bubble a", { hasText: "ENG-5" })).toHaveCount(0);
  await link.click();
  await expect(page.getByRole("dialog", { name: `${other.ref} Invoices` })).toBeVisible();
});
