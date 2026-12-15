// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11d: undo toasts answer ⌘Z / Ctrl+Z (item 11), Board menu › Move to another workspace (item 7),
// and search › Recent (item 8).
import { expect, test } from "@playwright/test";
import { board, card, team, uniq } from "./helpers.ts";

test("⌘Z / Ctrl+Z undoes: archiving a board comes back", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Archive board" }).click();
  await expect(page.getByText("Payments archived")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await owner.api.get(`/api/boards/${b.id}`)).json.board.archivedAt).toBeNull();
});

test("Board menu › Move to another workspace: the dialog, the move, and Undo", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  await card(owner, b.lists[0]!.id, "Refund flow");
  const other = uniq("Acme");
  const w2 = await owner.api.post("/api/workspaces", { name: other, title: "Product manager" });
  expect(w2.status, JSON.stringify(w2.json)).toBe(201);
  const page = await owner.page();
  await page.goto("/app");
  await page.evaluate((id) => { try { localStorage.setItem("kb-ws", id); } catch { /* private mode */ } }, ws);
  await page.goto(`/app/b/${b.prefix}`);
  await page.getByRole("button", { name: "Board menu" }).click();
  await page.getByRole("menuitem", { name: "Move to another workspace…" }).click();
  const dlg = page.getByRole("dialog", { name: "Move to another workspace" });
  await expect(dlg.getByText("Moves with the board")).toBeVisible();
  await expect(dlg.getByRole("radio", { name: other })).toHaveAttribute("aria-checked", "true");
  await expect(dlg.getByText("Card ids stay the same (PAY-1). Old links keep working.")).toBeVisible();
  await dlg.getByRole("button", { name: `Move to ${other}` }).click();
  await expect(page.getByText(`Moved to ${other}`)).toBeVisible();
  await expect.poll(async () => (await owner.api.get(`/api/boards/${b.id}`)).json.board.id).toBe(b.id);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => {
    const me = (await owner.api.get(`/api/workspaces/${ws}/boards`)).json;
    return (me.boards as { id: string }[] | undefined)?.some((x) => x.id === b.id) ?? false;
  }).toBe(true);
});

test("search › Recent: the board you opened is there, with its type line", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, uniq("Roadmap"), { prefix: "RM" });
  const name = (await owner.api.get(`/api/boards/${b.id}`)).json.board.name as string;
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page.getByText(name).first()).toBeVisible();
  await expect.poll(async () => ((await owner.api.get(`/api/workspaces/${ws}/search`)).json.recentItems as { id: string; hint: string }[]).map((x) => `${x.id}:${x.hint}`)).toContain(`${b.id}:Board`);
  await page.getByRole("button", { name: "Search" }).first().click();
  await expect(page.getByText("Recent", { exact: true })).toBeVisible();
});
