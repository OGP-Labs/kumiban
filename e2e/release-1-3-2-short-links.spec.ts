// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2: the address bar never shows a uuid. Opening a board, a card (from the board and from its Copy link
// address), a decision and an agent's chat by their short forms, and clicking through from them, keeps every address short.
import { expect, test } from "@playwright/test";
import { BASE, board, card, mcp, team, tokenAgent } from "./helpers.ts";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

test("the address bar never shows a uuid on board, card, decision and chat pages", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Short Paths", { prefix: "SPT" });
  const k = await card(owner, b.lists[0]!.id, "Retries");
  const ag = await tokenAgent(owner, ws, "Claude Code · Paths");
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  await m.call("hello", { repo: "northwind/paths-e2e", board_id: "SPT" });
  const d = await m.call("ask_person", { board_id: "SPT", card_id: k.ref, question: "Short or long?", wait_seconds: 0 });
  const page = await owner.page();
  const seen: string[] = [];
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) seen.push(f.url()); });

  await page.goto(`/app/b/SPT`);
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+\/b\/SPT$/); // 1.3.3: no name slug
  await page.getByText("Retries").first().click();
  await expect(page).toHaveURL(new RegExp(`\\?card=${k.ref}$`));
  await page.goto(`/app/card/${k.ref}`);
  await expect(page).toHaveURL(new RegExp(`/b/SPT\\?card=${k.ref}$`));
  await expect(page.locator("dialog[open]")).toBeVisible();
  await page.goto(`/app/decisions/${d.out.ref}`);
  await expect(page.getByText("Short or long?").first()).toBeVisible();
  await page.goto(`/app/decisions`);
  await page.getByText("Short or long?").first().click();
  await expect(page).toHaveURL(new RegExp(`/decisions/${d.out.ref}`));
  await page.goto(`/app/chat/${ag.slug}`);
  await expect(page.locator(".chatp")).toBeVisible();
  await page.goto(`/app/agents/${ag.slug}`);
  await expect(page.locator(".mghead")).toBeVisible();
  for (const u of seen) expect(u, u).not.toMatch(UUID);
  // a uuid in an address is not found
  await page.goto(`/app/card/${k.id}`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

// 1.3.3 (SPEC §11g item 12): Copy link toasts show the address; a file's Copy link is the card's link with ?file=<name>,
// and opening it shows that file's viewer; an old /b/PREFIX/<slug> address still opens the board.
test("Copy link shows the short address; a file link opens its viewer", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  await owner.ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const b = await board(owner, ws, "Copy Links", { prefix: "CPL" });
  const k = await card(owner, b.lists[0]!.id, "Retries");
  const slug = (await owner.api.get(`/api/workspaces/${ws}`)).json.workspace.slug as string;
  const bytes = Buffer.from("retry notes\n");
  const s = (await owner.api.post(`/api/cards/${k.id}/attachments`, { fileName: "retry notes.txt", mime: "text/plain", size: bytes.byteLength })).json as { attachment: { id: string }; upload: { url: string } };
  await owner.ctx.request.fetch(s.upload.url.startsWith("http") ? s.upload.url : `${BASE}${s.upload.url}`, { method: "PUT", headers: { origin: BASE, "content-type": "text/plain" }, data: bytes });
  expect((await owner.api.post(`/api/attachments/${s.attachment.id}/complete`)).status).toBeLessThan(300);
  const page = await owner.page();
  const host = new URL(BASE).host;

  await page.goto(`/w/${slug}/b/CPL/copy-links-old-slug`);
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/CPL$`));
  await page.goto(`/w/${slug}/card/${k.ref}`);
  await page.getByRole("button", { name: "Card actions" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText(`Link copied · ${host}/w/${slug}/card/${k.ref}`)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${BASE}/w/${slug}/card/${k.ref}`);

  await page.goto(`/w/${slug}/card/${k.ref}?file=${encodeURIComponent("retry notes.txt")}`);
  await expect(page).toHaveURL(new RegExp(`/b/CPL\\?card=${k.ref}&file=retry`));
  const viewer = page.getByRole("dialog", { name: "retry notes.txt" });
  await expect(viewer).toBeVisible();
  await viewer.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText(`Link copied · ${host}/w/${slug}/card/${k.ref}?file=retry%20notes.txt`)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${BASE}/w/${slug}/card/${k.ref}?file=retry%20notes.txt`);
});
