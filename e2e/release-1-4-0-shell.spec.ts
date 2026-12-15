// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0 shell: Create workspace opens the in-app dialog, B opens the Switch board quick switcher, an unknown
// workspace address shows the not-found page inside the shell, and the hidden sidebar stays hidden after a reload.
import { expect, test } from "@playwright/test";
import { board, team, uniq } from "./helpers.ts";

test("Create workspace: the in-app dialog makes the workspace and opens its Home", async ({ browser }) => {
  const { owner } = await team(browser);
  const page = await owner.page();
  await page.goto("/app");
  await page.locator(".side .wsbtn").click();
  await page.getByRole("menuitem", { name: "Create workspace" }).click();
  const dlg = page.getByRole("dialog", { name: "Create workspace" });
  await expect(dlg).toBeVisible();
  await expect(page).not.toHaveURL(/\/welcome/);
  await expect(dlg.getByText("Workspaces are separate: their own boards, people, agents and decisions.", { exact: false })).toBeVisible();
  await expect(dlg.getByText("The address follows the name.")).toBeVisible();
  const name = uniq("Client team");
  await dlg.getByLabel("Workspace name").fill(name);
  await expect(dlg.getByText(/Address: .*\/w\//)).toBeVisible();
  await dlg.getByRole("button", { name: "Colour #0F766E" }).click();
  await dlg.getByRole("button", { name: "Create workspace" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator(".side .wsbtn")).toContainText(name);
  await expect(page.getByText(`${name} created`)).toBeVisible();
});

test("B opens Switch board: type to narrow, Enter opens the board", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await board(owner, ws, "Payments", { prefix: "PAY" });
  await board(owner, ws, "Growth", { prefix: "GRO" });
  const page = await owner.page();
  await page.goto("/app");
  await expect(page.locator(".side .sboard").first()).toBeVisible();
  await page.keyboard.press("b");
  const dlg = page.getByRole("dialog", { name: "Switch board" });
  await expect(dlg.getByRole("combobox", { name: "Find a board" })).toBeFocused();
  await page.keyboard.type("grow");
  await expect(dlg.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/b\/GRO/);
  await page.keyboard.press("b");
  await page.keyboard.type("zzz");
  await expect(dlg.getByText("No boards match")).toBeVisible();
});

test("an unknown workspace address shows the not-found page inside the shell", async ({ browser }) => {
  const { owner } = await team(browser);
  const page = await owner.page();
  await page.goto("/w/no-such-workspace-here");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.locator(".side .wsbtn")).toBeVisible();
});

test("the hidden sidebar stays hidden after a reload; [ says how to bring it back", async ({ browser }) => {
  const { owner } = await team(browser);
  const page = await owner.page();
  await page.goto("/app");
  await expect(page.locator(".shell")).not.toHaveClass(/noside/);
  await page.locator("main").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("[");
  await expect(page.getByText("Sidebar hidden. Press [ or the ☰ button to bring it back.")).toBeVisible();
  await page.reload();
  await expect(page.locator(".shell")).toHaveClass(/noside/);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(page.locator(".shell")).not.toHaveClass(/noside/);
});
