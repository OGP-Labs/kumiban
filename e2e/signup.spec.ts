// SPDX-License-Identifier: FSL-1.1-MIT
// §14: sign up → verify email → onboarding → first board; reset password works and signs other sessions out;
// reset and sign-in never reveal whether an email exists. Invite links: used once, joins with the invited role.
import { expect, test } from "@playwright/test";
import { api, context, invite, linkIn, mail, PASSWORD, team, uniq } from "./helpers.ts";

test("sign up, verify, onboarding, first board", async ({ browser }) => {
  const ctx = await context(browser);
  const page = await ctx.newPage();
  const email = `${uniq("sam")}@example.test`;
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Sam Lee");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).not.toHaveURL(/\/signup/);
  const token = linkIn((await mail(email)).text, /\/verify\?token=([A-Za-z0-9_-]+)/);
  await page.goto(`/verify?token=${token}`);
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Name your workspace" })).toBeVisible();
  await page.getByLabel("Workspace name").fill("Sam's team");
  await page.getByRole("button", { name: "Continue" }).click();
  // steps 2 and 3 (prototype obStep): the address to send a developer, or the client tiles for your own agent
  const setup = page.getByRole("dialog", { name: "Set up Sam's team" });
  await expect(setup.getByText("Agents and guests are never billed.", { exact: false })).toBeVisible();
  await setup.getByRole("button", { name: "Skip for now" }).click();
  await expect(setup.getByRole("heading", { name: "Bring your developer’s agent" })).toBeVisible();
  await expect(setup.locator(".obaddr code")).toContainText("/mcp");
  await setup.getByRole("button", { name: "I’ll connect my own agent" }).click();
  await expect(setup.getByRole("button", { name: "Continue" })).toBeDisabled();
  await setup.getByRole("button", { name: /^Cursor/ }).click();
  await expect(setup.getByRole("button", { name: "Continue" })).toBeEnabled();
  // the rest can be skipped
  const sheet = page.getByRole("dialog");
  for (let i = 0; i < 2 && await sheet.isVisible().catch(() => false); i++) await page.keyboard.press("Escape");
  await expect(page.getByText("Product").first()).toBeVisible(); // the starter board
  const me = (await api(ctx.request).get("/api/me")).json;
  expect(me.user.verified).toBe(true);
  expect(me.workspaces.map((w: { name: string }) => w.name)).toContain("Sam's team");
  await ctx.close();
});

test("reset password signs other sessions out; reset and sign-in never reveal whether an email exists", async ({ browser }) => {
  const { owner: ana } = await team(browser);
  const other = await context(browser);
  expect((await api(other.request).post("/api/auth/signin", { email: ana.email, password: PASSWORD })).status).toBe(200);

  const anon = api((await context(browser)).request);
  const known = await anon.post("/api/auth/forgot", { email: ana.email });
  const unknown = await anon.post("/api/auth/forgot", { email: `${uniq("nobody")}@example.test` });
  expect(unknown.status).toBe(known.status);
  expect(unknown.json).toEqual(known.json);
  const badKnown = await anon.post("/api/auth/signin", { email: ana.email, password: "not the password at all" });
  const badUnknown = await anon.post("/api/auth/signin", { email: `${uniq("nobody")}@example.test`, password: "not the password at all" });
  expect(badKnown.status).toBe(401);
  expect(badUnknown.json).toEqual(badKnown.json);

  const token = linkIn((await mail(ana.email, /reset|password/i)).text, /\/reset\?token=([A-Za-z0-9_-]+)/);
  const page = await (await context(browser)).newPage();
  await page.goto(`/reset?token=${token}`);
  await expect(page.getByText(`For ${ana.email}.`)).toBeVisible();
  await page.getByLabel("New password", { exact: true }).fill("a brand new passphrase");
  await page.getByLabel("Confirm password", { exact: true }).fill("a brand new passphrase");
  await page.getByRole("button", { name: "Update password and sign in" }).click();
  await expect.poll(async () => (await api(other.request).get("/api/me")).status).toBe(401);
  expect((await anon.post("/api/auth/signin", { email: ana.email, password: "a brand new passphrase" })).status).toBe(200);
});

test("an invite link works once and joins with the invited role", async ({ browser }) => {
  const { owner: ana, ws } = await team(browser);
  const lee = await invite(browser, ana, ws, "admin");
  const me = (await lee.api.get("/api/me")).json;
  expect(me.workspaces.find((w: { id: string }) => w.id === ws)?.role).toBe("admin");
  const again = api((await context(browser)).request);
  const r = await again.post(`/api/invitations/${lee.token}/accept`, { name: "Someone Else", password: PASSWORD });
  expect(r.status).toBeGreaterThanOrEqual(400);
  const page = await (await context(browser)).newPage();
  await page.goto(`/invite/${lee.token}`);
  await expect(page.getByRole("heading").first()).toContainText(/used|expired|doesn[’']t work|no longer/i);
});
