// SPDX-License-Identifier: FSL-1.1-MIT
// The harness itself: the server is up, the owner from global setup can sign in and the app shows their workspace.
import { expect, test } from "@playwright/test";
import { OWNER, owner } from "./helpers.ts";

test("server is up and the owner reaches the app", async ({ browser, request }) => {
  expect((await (await request.get("/health")).json()).ok).toBe(true);
  const ana = await owner(browser);
  const page = await ana.page();
  await page.goto("/app");
  await expect(page.getByText(OWNER.workspace).first()).toBeVisible();
  await ana.ctx.close();
});
