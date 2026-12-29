// SPDX-License-Identifier: FSL-1.1-MIT
// Agents: no Settings › Agents tab and the address box on the Agents page; the
// spending-limit chip on the Agents page and the capped chat header and note; links an agent sends show as links.
import { expect, test } from "@playwright/test";
import { board, mcp, team, tokenAgent } from "./helpers.ts";
// the chat panel opens from /app/chat; pick the agent in the conversation list

test("no Agents tab in Settings; Kumiban's address is on the Agents page", async ({ browser }) => {
  const { owner } = await team(browser);
  const page = await owner.page();
  await page.goto("/app?settings=account");
  await expect(page.locator("dialog[open].setdlg nav").getByRole("button", { name: "Account", exact: true })).toBeVisible();
  await expect(page.locator("dialog[open].setdlg nav").getByRole("button", { name: "Agents", exact: true })).toHaveCount(0);

  await page.goto("/app/agents");
  const box = page.getByRole("region", { name: "Kumiban’s address" });
  await expect(box).toBeVisible();
  await expect(box.getByText("The same for every workspace")).toBeVisible();
  // 1.26.0: Connect Claude Code three ways; the plugin is the default, Direct entry shows the user-scope add
  await expect(box.getByText(/\/plugin install kumiban@kumiban/)).toBeVisible();
  await box.getByRole("tab", { name: "Direct entry" }).click();
  await expect(box.getByText(/claude mcp add --scope user/)).toBeVisible();
  await expect(box.getByRole("button", { name: "Connect an agent" })).toBeVisible();
});

test("spending limit: chip on the Agents page row, header and note in the chat; another call clears it", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const ag = await tokenAgent(owner, ws);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  const at = new Date(Date.now() + 3 * 3600e3);
  at.setSeconds(0, 0);
  const hm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  expect((await m.call("report_limit", { resets_at: at.toISOString(), note: "Daily budget of $20 used" })).error).toBeNull();

  const page = await owner.page();
  await page.goto("/app/agents");
  await expect(page.getByText(`Spending limit · back ${hm}`)).toBeVisible();

  // 1.23.0 (SPEC §11n item 3): the only conversation opens straight in, no list
  await page.goto("/app/chat");
  await expect(page.getByText(`Spending limit reached · back around ${hm}`)).toBeVisible();
  await expect(page.getByText(/reached the daily spending limit Ana set where it runs \(not in Kumiban\)\. It expects to carry on around/)).toBeVisible();
  await expect(page.getByText("“Daily budget of $20 used”")).toBeVisible();

  expect((await m.call("list_my_cards")).error).toBeNull();
  await page.goto("/app/agents");
  await expect(page.getByText(/Spending limit/)).toHaveCount(0);
});

test("a link an agent sends shows as a link in the chat", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await board(owner, ws, "Payments", { prefix: "PAY" });
  const ag = await tokenAgent(owner, ws);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  expect((await m.call("hello", { repo: "northwind/payments", board_id: "PAY" })).error).toBeNull();
  expect((await m.call("send_message", { body: "The design is here", user_id: owner.id, links: [{ title: "Checkout design", url: "https://design.example.test/file/1" }] })).error).toBeNull();
  const page = await owner.page();
  // 1.23.0 (SPEC §11n item 3): the only conversation opens straight in, no list
  await page.goto("/app/chat");
  const link = page.getByRole("link", { name: /Checkout design/ });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "https://design.example.test/file/1");
  await expect(link).toHaveAttribute("rel", /noopener/);
});
