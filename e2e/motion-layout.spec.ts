// SPDX-License-Identifier: FSL-1.1-MIT
// Motion and layout (SPEC §11e): a checklist item drags as a lifted copy
// and lands in another checklist, the Activity drawer sits left of the chat panel, and a small dialog sits 36 px from
// the top of the viewport.
import { expect, test } from "@playwright/test";
import { board, card, team } from "./helpers.ts";

test("checklist item: lifted copy while dragging, lands in another checklist", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Drag items");
  const k = await card(owner, b.lists[0]!.id, "Two checklists");
  const mk = async (title: string, items: string[]) => {
    const cl = (await owner.api.post(`/api/cards/${k.id}/checklists`, { title })).json.checklist as { id: string };
    for (const text of items) expect((await owner.api.post(`/api/checklists/${cl.id}/items`, { text })).status).toBe(201);
    return cl.id;
  };
  await mk("First", ["Alpha", "Bravo"]);
  const second = await mk("Second", ["Charlie", "Delta"]);

  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}?card=${k.ref}`);
  const from = page.locator(".ci", { hasText: "Alpha" }).first();
  const to = page.getByRole("region", { name: "Checklist Second" }).locator(".ci", { hasText: "Delta" });
  await expect(to).toBeVisible();
  const a = (await from.boundingBox())!, d = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width - 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width - 40, a.y + a.height / 2 + 12, { steps: 4 });
  // the lifted copy follows the pointer; the item's own place is the 36 px gap
  await expect(page.locator(".ci.dragghost", { hasText: "Alpha" })).toBeVisible();
  await expect(page.locator(".ci.ph")).toHaveCount(1);
  await page.mouse.move(d.x + d.width - 40, d.y + d.height / 2 - 4, { steps: 12 });
  // the gap opens live in the other checklist, before the drop
  await expect(page.getByRole("region", { name: "Checklist Second" }).locator(".ci.ph")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".ci.dragghost")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Checklist Second" }).locator(".ci", { hasText: "Alpha" })).toBeVisible();
  await expect.poll(async () => {
    const det = (await owner.api.get(`/api/cards/${k.id}`)).json as { checklists: { id: string; items: { text: string }[] }[] };
    return det.checklists.find((c) => c.id === second)?.items.map((i) => i.text).includes("Alpha");
  }).toBe(true);
});

test("Activity drawer sits left of the chat panel; a small dialog sits 36 px from the top", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Motion");
  const page = await owner.page();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { try { localStorage.setItem("kb-chat-open", "1"); } catch { /* private mode */ } });
  await page.goto(`/app/b/${b.prefix}`);
  const chat = page.locator("aside.chatp");
  await expect(chat).toBeVisible();
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Activity" }).click();
  const drawer = page.getByRole("dialog", { name: "Activity" });
  await expect(drawer).toBeVisible();
  // measure at rest: a fixed wait sometimes caught the last few px of slideIn (translateX 24px → 0) on a slow runner
  await drawer.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await chat.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const dr = (await drawer.boundingBox())!, cp = (await chat.boundingBox())!;
  expect(dr.x + dr.width).toBeLessThanOrEqual(cp.x + 1);
  expect(Math.round(dr.y)).toBe(56);
  expect(Math.round(dr.width)).toBe(400);
  await drawer.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Name, colour and visibility" }).click();
  const dlg = page.getByRole("dialog", { name: "Edit board" });
  await expect(dlg).toBeVisible();
  await page.waitForTimeout(350); // modalIn
  const box = (await dlg.boundingBox())!;
  expect(Math.abs(box.y - 36)).toBeLessThanOrEqual(4);
  expect(Math.round(box.width)).toBeLessThanOrEqual(620);
});
