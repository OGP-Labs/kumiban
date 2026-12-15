// SPDX-License-Identifier: FSL-1.1-MIT
// §14 app-wide: shortcuts work and are off while typing; light and dark themes apply; usable at 390 px (sidebar slides
// over, no sideways scroll); no user or agent text is ever rendered as HTML; a brand-new workspace is never blank.
import { expect, test } from "@playwright/test";
import { board, card, context, mcp, team, tokenAgent } from "./helpers.ts";

test("shortcuts: ? lists them, / opens search, and neither fires while typing", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  await card(owner, b.lists[0]!.id, "Refund flow");
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page.getByText("Refund flow").first()).toBeVisible();
  await page.keyboard.press("Shift+Slash");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
  await page.keyboard.press("/");
  const search = page.getByRole("combobox", { name: "Search cards, decisions, boards and agents" });
  await expect(search).toBeFocused();
  await search.fill("Refund");
  await expect(page.getByRole("option").filter({ hasText: "Refund flow" }).first()).toBeVisible();
  // typing "?" in the search box types it instead of opening the shortcuts list
  await search.press("Shift+Slash");
  await expect(search).toHaveValue("Refund?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
});

test("themes: the account's light and dark choices apply to the page", async ({ browser }) => {
  const { owner } = await team(browser);
  const page = await owner.page();
  for (const [theme, cls] of [["dark", "t-dark"], ["light", "t-light"]] as const) {
    expect((await owner.api.patch("/api/me", { theme })).status).toBe(200);
    await page.goto("/app");
    await expect(page.locator("html")).toHaveClass(new RegExp(cls));
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const lum = (bg.match(/\d+/g) ?? []).slice(0, 3).map(Number).reduce((a, n) => a + n, 0) / 3;
    if (theme === "dark") expect(lum).toBeLessThan(80); else expect(lum).toBeGreaterThan(180);
  }
});

test("390 px: the sidebar slides over and nothing scrolls sideways", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const ctx = await context(browser, { width: 390, height: 844 });
  await ctx.addCookies(await owner.ctx.cookies());
  const page = await ctx.newPage();
  for (const path of ["/app", `/app/b/${b.prefix}`, "/app/decisions", "/app/agents"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide, `${path} scrolls sideways`).toBeLessThanOrEqual(1);
  }
  await page.goto("/app");
  const menu = page.getByRole("button", { name: "Open menu" });
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await ctx.close();
});

test("user and agent text is never rendered as HTML", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const evil = `<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>`;
  const k = await card(owner, b.lists[0]!.id, `Title ${evil}`);
  expect((await owner.api.patch(`/api/cards/${k.id}`, { description: `Desc ${evil}` })).status).toBe(200);
  expect((await owner.api.post(`/api/cards/${k.id}/comments`, { body: `Comment ${evil}` })).status).toBe(201);
  const ag = await tokenAgent(owner, ws);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  await m.call("ask_person", { card_id: `PAY-${k.number}`, question: `Agent ${evil}`, context: `Context ${evil}`, wait_seconds: 0 });
  const page = await owner.page();
  for (const path of [`/app/b/${b.prefix}`, `/app/card/${k.ref}`, "/app/decisions"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await page.locator("main img[src='x'], main script").count()).toBe(0);
  }
});

test("a brand-new workspace never shows a blank screen", async ({ browser }) => {
  const { owner } = await team(browser);
  const page = await owner.page();
  for (const path of ["/app", "/app/decisions", "/app/agents", "/app/chat"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect((await page.locator("main").first().innerText()).trim().length, `${path} is blank`).toBeGreaterThan(10);
  }
});

test("Home loads in two round trips: config and me come with the page, and nothing is fetched twice", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  // Recently opened shows with more than 4 boards and at least 2 opened (SPEC §11g item 14)
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const growth = await board(owner, ws, "Growth", { prefix: "GRO" });
  for (const [name, prefix] of [["Mobile", "MOB"], ["Billing", "BIL"], ["Infra", "INF"]] as const) await board(owner, ws, name, { prefix });
  const page = await owner.page();
  await page.goto(`/app/b/${growth.prefix}`);
  await expect(page.getByText("Growth").first()).toBeVisible();
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page.getByText("Payments").first()).toBeVisible();
  await page.addInitScript(() => { try { localStorage.setItem("kb-chat-open", "1"); } catch { /* private mode */ } }); // the chat panel opens with the page
  const calls: string[] = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) calls.push(u.pathname + u.search); });
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Recently opened" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(calls.filter((c) => c === "/api/me" || c === "/api/config"), "config and me come in the page").toEqual([]);
  expect(calls.filter((c) => c === `/api/workspaces/${ws}/chat`), "one GET /chat for the count and the panel").toHaveLength(1);
  expect(calls.filter((c) => c.startsWith(`/api/workspaces/${ws}/boards`)), "one boards call brings the list and the tile stats").toEqual([`/api/workspaces/${ws}/boards?stats=1`]);
  // Recently opened uses the All boards tile: colour dot before the name, and the footer
  const recent = page.locator("section", { has: page.getByRole("heading", { name: "Recently opened" }) }).locator(".btile").first();
  await expect(recent.locator(".tname .bdot")).toHaveCount(1);
  await expect(recent.locator(".tfoot")).toContainText("No cards yet");
});

test("search › New card shows on a board, \"in <first list>\", and opens that list's composer", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const page = await owner.page();
  // off a board the empty state has four actions and no New card (prototype search.js ACT)
  await page.goto("/app");
  await page.getByRole("button", { name: /Search cards, decisions, boards and agents/ }).click();
  const pal = page.getByRole("dialog", { name: "Search" });
  await expect(pal.getByRole("option", { name: /Go to Decisions/ })).toBeVisible();
  await expect(pal.getByText(/^New card/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto(`/app/b/${b.prefix}`);
  await page.getByRole("button", { name: /Search cards, decisions, boards and agents/ }).click();
  await expect(pal.getByText(`in ${b.lists[0]!.name}`)).toBeVisible();
  await pal.getByText(/^New card/).click();
  await expect(page.locator("[data-list]").first().getByRole("textbox", { name: "Card title" })).toBeFocused();
});
