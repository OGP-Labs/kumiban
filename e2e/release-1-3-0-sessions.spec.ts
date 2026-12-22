// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: Message on a session opens that session's own chat (no To row; the header
// names the session, its status and cards); once the session ends the chat is read-only with Continue in main chat and
// Hand to another session; the conversation list shows the session chat under its agent.
import { expect, test } from "@playwright/test";
import { board, card, mcp, team, tokenAgent } from "./helpers.ts";

test("session chat: opened from Message, no To row, read-only once the session ends", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const ag = await tokenAgent(owner, ws);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  expect((await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" })).error).toBeNull();
  expect((await m.call("set_working", { card_id: `PAY-${k.number}`, note: "Writing the refund window" })).error).toBeNull();

  const page = await owner.page();
  await page.goto("/app/agents");
  await page.locator(".agsn", { hasText: /1 working/ }).click(); // 1.21.0: the one count text
  const row = page.locator(".agss li").first();
  await expect(row.getByText("Working", { exact: true })).toBeVisible();
  // the second line says how it hears people; it hasn't started its check
  await expect(row.getByText("Not listening · Not started")).toBeVisible();
  // 1.23.0 (SPEC §11n item 2): the title (here the card, "PAY-n · title") leads, "Working on PAY-n" under it
  await expect(row.getByRole("link", { name: `PAY-${k.number}`, exact: true })).toBeVisible();
  await expect(row.locator(".sttl b")).toContainText(`PAY-${k.number} · `);
  await row.getByRole("button", { name: /Message this session/ }).click();

  const panel = page.locator(".chatp");
  await expect(panel.locator(".chead .chip", { hasText: "Session" })).toBeVisible();
  await expect(panel.locator(".chead")).toContainText("Payments");
  await expect(panel.locator(".chead")).toContainText(`Working on PAY-${k.number}`);
  await expect(panel.getByRole("button", { name: "Which session gets this message" })).toHaveCount(0);
  await panel.getByRole("textbox", { name: /^Message / }).fill("Only for this session");
  await panel.getByRole("textbox", { name: /^Message / }).press("Enter");
  await expect(panel.getByText("Only for this session")).toBeVisible();
  const got = await m.call("read_messages", {});
  expect(JSON.stringify(got.out)).toContain("Only for this session");

  // the session ends: read-only history
  await m.end();
  await page.goto("/app/chat");
  await page.locator(".crow", { hasText: "Claude Code · e2e" }).waitFor();
  await page.locator(".sthread", { hasText: "Payments" }).click();
  await expect(panel.getByText(/This session ended .*\. It won’t read new messages here\./)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Hand to another session" })).toBeVisible();
  await expect(panel.getByRole("textbox", { name: /^Message / })).toHaveCount(0);
  await panel.getByRole("button", { name: "Continue in main chat" }).click();
  await expect(panel.locator(".chead .chip", { hasText: "Session" })).toHaveCount(0);
  await expect(panel.getByRole("textbox", { name: /^Message / })).toBeVisible();
});
