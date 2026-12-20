// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Workspace › Data and privacy. An admin turns on Minimal notifications for everyone for
// everyone; a member sees the box read-only, and their own switch in Settings › Notifications shows on and locked.
import { expect, test } from "@playwright/test";
import { context, invite, team } from "./helpers.ts";

test("Data and privacy: an admin toggles minimal emails; a member sees it disabled and locked on for them", async ({ browser }) => {
  const { owner, ws, wsName } = await team(browser);
  const admin = await invite(browser, owner, ws, "admin");
  const member = await invite(browser, owner, ws, "member");

  const a = await admin.page();
  await a.goto("/app?settings=workspace");
  const box = a.locator("section#data");
  await expect(box.getByRole("heading", { name: "Data and privacy" })).toBeVisible();
  await expect(box.getByText("We email you a link that works for 7 days.", { exact: false })).toBeVisible();
  await expect(box.getByRole("button", { name: "Export workspace" })).toBeEnabled();
  await box.getByText("How long we keep things").click();
  await expect(box.getByRole("cell", { name: "12 months from each message" })).toBeVisible();
  await expect(box.getByRole("link", { name: "See the list in the privacy policy" })).toHaveAttribute("href", /\/privacy/);
  const minimal = box.getByRole("checkbox", { name: /Minimal notifications for everyone/ });
  await expect(minimal).not.toBeChecked();
  await minimal.check();
  await expect(a.getByText("Minimal notifications are on for everyone")).toBeVisible();
  await expect.poll(async () => (await owner.api.get(`/api/workspaces/${ws}`)).json.workspace.minimalEmail).toBe(true);

  const m = await member.page();
  await m.goto("/app?settings=workspace");
  const mbox = m.locator("section#data");
  const mmin = mbox.getByRole("checkbox", { name: /Minimal notifications for everyone/ });
  await expect(mmin).toBeChecked();
  await expect(mmin).toBeDisabled();
  await expect(mbox.getByText("Only the owner and admins can change this.", { exact: false })).toBeVisible();
  await expect(mbox.getByRole("button", { name: "Export workspace" })).toBeDisabled();
  expect((await member.api.patch(`/api/workspaces/${ws}`, { minimalEmail: false })).status).toBe(403);

  // Settings › Notifications: on and locked while the workspace has it on
  await m.goto("/app?settings=notifications");
  const me = m.locator("#minMe");
  await expect(me).toBeChecked();
  await expect(me).toBeDisabled();
  await expect(m.getByText(`On for everyone in ${wsName}. An owner or admin set this.`)).toBeVisible();

  // off again: the member's own switch is theirs to change
  expect((await admin.api.patch(`/api/workspaces/${ws}`, { minimalEmail: false })).status).toBe(200);
  await m.reload();
  await m.goto("/app?settings=notifications");
  await expect(m.locator("#minMe")).toBeEnabled();
  await m.locator("#minMe").check();
  await expect(m.getByText("Minimal notifications are on for you")).toBeVisible();
});

test("/privacy: numbered Contents that jump to sections, and the retention table", async ({ browser }) => {
  const ctx = await context(browser);
  const p = await ctx.newPage();
  await p.goto("/privacy");
  await expect(p.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
  const toc = p.getByRole("navigation", { name: "Contents" });
  await expect(toc.getByRole("link")).toHaveCount(11);
  await toc.getByRole("link", { name: "6. How long we keep it" }).click();
  await expect(p.getByRole("heading", { level: 2, name: "6. How long we keep it" })).toBeInViewport();
  await expect(p.getByRole("cell", { name: "Chat with agents" })).toBeVisible();
  await p.goto("/terms");
  await expect(p.getByRole("navigation", { name: "Contents" }).getByRole("link")).toHaveCount(11);
  await ctx.close();
});
