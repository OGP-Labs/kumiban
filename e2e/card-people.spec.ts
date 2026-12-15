// SPDX-License-Identifier: FSL-1.1-MIT
// People on cards (SPEC §11e item 11): add a person through the People
// picker by searching, the guest marker and footer note, the add toast, and the card face's owner + 2 people + "+n".
import { expect, test } from "@playwright/test";
import { board, card, invite, team } from "./helpers.ts";

test("People picker: search, add with a toast, guests marked; the card face shows owner, 2 people and +n", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments");
  const k = await card(owner, b.lists[0]!.id, "Retry webhooks");
  expect((await owner.api.patch(`/api/cards/${k.id}`, { ownerId: owner.id })).status).toBe(200);
  const marek = await invite(browser, owner, ws, "member", { name: "Marek Novak" });
  const lena = await invite(browser, owner, ws, "member", { name: "Lena Ito" });
  const gina = await invite(browser, owner, ws, "guest", { name: "Gina Guest", boardId: b.id });

  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}?card=${k.ref}`);
  const field = page.locator("[data-field=people]");
  await field.getByRole("button", { name: "Add people" }).click();
  const pick = page.getByRole("menu", { name: "People on this card" });
  await expect(pick.getByText("Can see Payments")).toBeVisible();
  await expect(pick.getByText(/like the owner\. Ana owns it\./)).toBeVisible();
  // the owner isn't offered; the guest is marked
  await expect(pick.getByRole("menuitemcheckbox", { name: /Ana Ruiz/ })).toHaveCount(0);
  await expect(pick.getByRole("menuitemcheckbox", { name: /Gina Guest/ })).toContainText("guest");

  await pick.getByRole("searchbox", { name: "Find a person" }).fill("mar");
  await expect(pick.getByRole("menuitemcheckbox")).toHaveCount(1);
  await pick.getByRole("menuitemcheckbox", { name: /Marek Novak/ }).click();
  await expect(page.getByText("Marek added. They get this card’s comments and decisions.")).toBeVisible();
  await expect(pick.getByRole("menuitemcheckbox", { name: /Marek Novak/ })).toHaveAttribute("aria-checked", "true");
  await expect(field.getByRole("button", { name: "Remove Marek Novak from this card" })).toBeVisible();
  await expect(field.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  await expect.poll(async () => (await owner.api.get(`/api/cards/${k.id}/people`)).json.people.map((p: { id: string }) => p.id)).toEqual([marek.id]);

  // two more people: the face shows the owner, 2 people and "+1"; the tooltip names the owner first
  for (const p of [lena, gina]) expect((await owner.api.put(`/api/cards/${k.id}/people/${p.id}`)).status).toBe(200);
  await page.goto(`/app/b/${b.prefix}`);
  const stack = page.locator(`[data-card="${k.id}"] .avstack`);
  await expect(stack).toHaveAttribute("title", /^Ana Ruiz \(owner\), /);
  await expect(stack).toHaveAttribute("title", /Marek Novak/);
  await expect(stack.locator(".avmore")).toHaveText("+1");
});
