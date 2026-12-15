// SPDX-License-Identifier: FSL-1.1-MIT
// Loading states (SPEC §11d item 31, §11e item 32) on a throttled network:
// nothing for 300 ms, then the skeleton for at least 300 ms with aria-busy and a hidden status; a failed load shows
// "Couldn’t load this board" with Try again; a refused edit rolls back with a toast saying why. The 300 ms minimum
// is unit-tested with a fake clock (test/loading-states.test.ts), so no test here races a fast server.
import { expect, test } from "@playwright/test";
import { board, card, team } from "./helpers.ts";

const BOARD_API = /\/api\/boards\/[0-9a-f-]{36}$/;

test("board: skeleton after 300 ms, content after, never a flash", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Slow board");
  await card(owner, b.lists[0]!.id, "Shows after the skeleton");
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+\/b\//);
  await page.route(BOARD_API, async (r) => { await new Promise((res) => setTimeout(res, 1500)); await r.continue(); });
  await page.reload();
  const reg = page.locator('[data-sk="board"]');
  await expect(reg).toHaveAttribute("aria-busy", "true");
  await expect(reg.getByRole("status")).toHaveText("Loading board…");
  await expect(reg.locator(".skcol").first()).toBeVisible();
  await expect(page.getByText("Shows after the skeleton")).toBeVisible({ timeout: 10_000 });
  await expect(reg).toHaveCount(0);
  await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
});

test("board: a failed load shows the error, and Try again loads it", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Flaky board");
  const page = await owner.page();
  // open the board's short address first (it resolves through the same API), then fail its load
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+\/b\//);
  let fail = true;
  await page.route(BOARD_API, async (r) => { if (fail) await r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable", message: "Down" } }) }); else await r.continue(); });
  await page.reload();
  const alert = page.getByRole("alert").filter({ hasText: "Couldn’t load this board" });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("Check your connection and try again. Nothing you changed is lost.");
  fail = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".cols")).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test("card: a refused edit rolls back with a toast that says why", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Rollback");
  const k = await card(owner, b.lists[0]!.id, "Will not move");
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}?card=${k.ref}`);
  const dlg = page.getByRole("dialog", { name: new RegExp(k.ref) });
  await expect(dlg.getByRole("textbox").first()).toBeVisible();
  await page.route(new RegExp(`/api/cards/${k.id}$`), (r) => r.request().method() === "PATCH"
    ? r.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "forbidden", message: "No" } }) }) : r.continue());
  await dlg.locator("textarea.cdt").fill("Renamed");
  await dlg.locator("textarea.cdt").blur();
  await expect(page.getByText("Couldn’t save that. You don’t have access any more.")).toBeVisible();
});

test("Home: a failed decisions or boards load shows the error with Try again, not an empty workspace", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await board(owner, ws, "Still here");
  const page = await owner.page();
  let fail = true;
  const down = { status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable", message: "Down" } }) };
  await page.route(/\/api\/workspaces\/[0-9a-f-]{36}\/(decisions|boards)(\?.*)?$/, async (r) => { if (fail) await r.fulfill(down); else await r.continue(); });
  await page.goto("/app");
  const alerts = page.getByRole("alert").filter({ hasText: "Couldn’t load this list" });
  await expect(alerts).toHaveCount(2); // Decisions waiting on you, and All boards
  await expect(page.getByText("Nothing is waiting on you")).toHaveCount(0);
  fail = false;
  await alerts.first().getByRole("button", { name: "Try again" }).click();
  await expect(alerts).toHaveCount(1);
  await alerts.first().getByRole("button", { name: "Try again" }).click();
  await expect(alerts).toHaveCount(0);
  await expect(page.getByText("Still here").first()).toBeVisible();
});

// 1.4.0 close-out: the Decisions page's first load is one split skeleton, list and detail (prototype loading.js)
test("Decisions: the first load shows one split skeleton, then the page", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await board(owner, ws, "Decided");
  const page = await owner.page();
  await page.goto("/app/decisions");
  await expect(page.getByRole("heading", { name: "Decisions" })).toBeVisible();
  await page.route(/\/api\/workspaces\/[0-9a-f-]{36}\/decisions\?/, async (r) => { await new Promise((res) => setTimeout(res, 1500)); await r.continue(); });
  await page.reload();
  const reg = page.locator('[data-sk="decisionsplit"]');
  await expect(reg).toHaveAttribute("aria-busy", "true");
  await expect(reg.getByRole("status")).toHaveText("Loading decisions…");
  await expect(reg.locator(".sksplit > div")).toHaveCount(2);
  await expect(page.locator('[data-sk="decisions"]')).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Decisions" })).toBeVisible({ timeout: 10_000 });
  await expect(reg).toHaveCount(0);
});
