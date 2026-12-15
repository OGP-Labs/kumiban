// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Account and Workspace as drawn (SPEC §11g item 13): one Name + Job title form with one Save, the
// Password box with Confirm new password and the reset link, and Layout shown disabled to members.
import { expect, test } from "@playwright/test";
import { invite, mail, PASSWORD, team } from "./helpers.ts";

test("Account: one Save for name and job title; the password needs a matching confirm; Forgot it emails a link", async ({ browser }) => {
  const { owner } = await team(browser);
  const p = await owner.page();
  await p.goto("/app?settings=account");
  const pane = p.locator(".set .pane");
  await pane.getByLabel("Name", { exact: true }).fill("Ana Renamed");
  await pane.getByLabel(/Job title/).fill("Designer");
  await pane.locator(".acctname").getByRole("button", { name: "Save" }).click();
  await expect(p.getByText("Saved", { exact: true })).toBeVisible();
  const me = (await owner.api.get("/api/me")).json;
  expect(me.user.name).toBe("Ana Renamed");
  expect(me.workspaces[0].title).toBe("Designer");

  const pw = pane.locator("section[aria-labelledby=s-pw]");
  await pw.getByLabel("Current password", { exact: true }).fill(PASSWORD);
  await pw.getByLabel("New password", { exact: true }).fill("another long passphrase");
  await pw.getByLabel("Confirm new password", { exact: true }).fill("not the same one");
  await pw.getByRole("button", { name: "Change password" }).click();
  await expect(pw.getByText("Passwords don't match.")).toBeVisible();

  await pw.getByRole("button", { name: "Forgot it? Email me a reset link" }).click();
  await expect(p.getByText(`Reset link sent to ${owner.email}`)).toBeVisible();
  expect((await mail(owner.email, /reset|password/i)).text).toMatch(/\/reset\?token=/);
});

test("Workspace: a member sees Layout and Import disabled; the only workspace can't be deleted", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const member = await invite(browser, owner, ws, "member");
  const m = await member.page();
  await m.goto("/app?settings=workspace");
  const pane = m.locator(".set .pane");
  await expect(pane.getByRole("heading", { name: "Layout" })).toBeVisible();
  await expect(pane.getByRole("switch")).toBeDisabled();
  await expect(pane.getByRole("button", { name: "Import from Trello" })).toBeDisabled();

  const o = await owner.page();
  await o.goto("/app?settings=workspace");
  await expect(o.getByText("You need at least one workspace. Create another before deleting this one.")).toBeVisible();
  await expect(o.getByRole("button", { name: "Delete workspace" })).toBeDisabled();
});

test("Import page as drawn: the owner gets the box and Start an import; a member is told whom to ask", async ({ browser }) => {
  const { owner, ws, wsName } = await team(browser);
  const member = await invite(browser, owner, ws, "member");
  const m = await member.page();
  await m.goto("/app/import");
  await expect(m.getByText(`Only the owner and admins of ${wsName} can import boards. Ask Ana Ruiz or an admin to bring your Trello boards over.`)).toBeVisible();
  await expect(m.getByRole("link", { name: "Go to Home" })).toBeVisible();

  const o = await owner.page();
  await o.goto("/app/import");
  await o.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(o.getByText("Your Trello boards stay as they are.", { exact: false })).toBeVisible();
  await expect(o.getByRole("heading", { name: "Import", exact: true })).toBeVisible();
  await expect(o.getByRole("button", { name: "Start an import" })).toBeVisible();
});
