// SPDX-License-Identifier: FSL-1.1-MIT
// Agent sign-in while signed out (prototype authzView): "Sign in to connect <client>", and the sign-in brings the
// person back to the same request, so the agent's context survives.
import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import { BASE, context, PASSWORD, team } from "./helpers.ts";

test("signed out, the consent page asks to sign in for that client and comes back to it", async ({ browser }) => {
  const { owner, wsName } = await team(browser);
  const reg = await owner.api.post("/register", { client_name: "Claude Code", redirect_uris: ["http://localhost:4567/callback"] });
  expect(reg.status, JSON.stringify(reg.json)).toBe(201);
  const challenge = crypto.createHash("sha256").update(crypto.randomBytes(32).toString("base64url")).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: reg.json.client_id, redirect_uri: "http://localhost:4567/callback", code_challenge: challenge, code_challenge_method: "S256", state: "e2e", resource: `${BASE}/mcp` });

  const page = await (await context(browser)).newPage();
  await page.goto(`/authorize?${q}`);
  await page.waitForURL(/\/authorize\?req=/);
  const req = new URL(page.url()).searchParams.get("req");
  await expect(page.getByRole("heading", { name: "Sign in to connect Claude Code" })).toBeVisible();
  await expect(page.getByText("Claude Code wants to connect to Kumiban. Sign in first, then pick the workspace it joins.")).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Connect Claude Code to Kumiban" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("req")).toBe(req);
  await expect(page.getByText(wsName)).toBeVisible();
});
