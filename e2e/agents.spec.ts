// SPDX-License-Identifier: FSL-1.1-MIT
// §14 agents: connecting by token and the first tool call flips the agent to Connected; rotating a token kills the
// old one at once; ask_person → the owner is notified → answering returns to the waiting call within 2 s; changing the
// card owner reroutes open agent decisions.
import { expect, test } from "@playwright/test";
import { board, card, invite, mcp, team, tokenAgent } from "./helpers.ts";

test("connect by token, first call flips to Connected, rotate kills the old token", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const ag = await tokenAgent(owner, ws);
  expect((await owner.api.get(`/api/agents/${ag.id}`)).json.agent.status).not.toBe("connected");
  const m = mcp(owner.ctx.request, ag.token);
  expect((await m.init()).status).toBe(200);
  expect((await m.rpc("tools/list")).status).toBe(200);
  await expect.poll(async () => (await owner.api.get(`/api/agents/${ag.id}`)).json.agent.status).toBe("connected");

  const page = await owner.page();
  await page.goto(`/app/agents/${ag.slug}`);
  await expect(page.getByText(/Connected/).first()).toBeVisible();

  const fresh = (await owner.api.post(`/api/agents/${ag.id}/rotate`)).json.token as string;
  expect((await mcp(owner.ctx.request, ag.token).init()).status).toBe(401);
  expect((await mcp(owner.ctx.request, fresh).init()).status).toBe(200);
});

test("ask_person: decision on the card, owner notified, answer returns to the waiting call within 2 s; owner change reroutes", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const ag = await tokenAgent(owner, ws);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  expect((await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" })).error).toBeNull();

  const pending = m.call("ask_person", { card_id: `PAY-${k.number}`, question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 30 });
  let id = "";
  await expect.poll(async () => (id = (await owner.api.get(`/api/workspaces/${ws}/decisions`)).json.decisions[0]?.id ?? "")).not.toBe("");
  const bell = (await owner.api.get(`/api/workspaces/${ws}/notifications`)).json.notifications as { type: string }[];
  expect(bell.some((n) => n.type === "ask")).toBe(true);
  expect((await owner.api.get(`/api/cards/${k.id}/decisions`)).json.decisions.length).toBe(1);
  const t0 = Date.now();
  expect((await owner.api.post(`/api/decisions/${id}/answer`, { option: "A" })).status).toBe(200);
  const r = await pending;
  expect(Date.now() - t0).toBeLessThan(2000);
  expect(r.out.answer_label).toBe("Yes");

  // the person sees the Decision chip on the card face in the app
  const q = await m.call("ask_person", { card_id: `PAY-${k.number}`, question: "Who reviews?", wait_seconds: 0 });
  const page = await owner.page();
  await page.goto(`/app/b/${b.prefix}`);
  await expect(page.getByText(/decision/i).first()).toBeVisible();

  const marek = await invite(browser, owner, ws, "member", { name: "Marek Novak" });
  expect((await owner.api.patch(`/api/cards/${k.id}`, { ownerId: marek.id })).status).toBe(200);
  expect((await marek.api.get(`/api/decisions/${q.out.decision_id}`)).json.decision.to.id).toBe(marek.id);
});

test("rotate shows the token once; a card's Agents picker adds and removes with Undo", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const ag = await tokenAgent(owner, ws);
  const page = await owner.page();
  await page.goto(`/app/agents/${ag.slug}`);
  await page.getByRole("button", { name: "Rotate token" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Rotate token" }).click();
  const once = page.getByRole("dialog", { name: /New token for/ });
  await expect(once.getByText("Copy it now. You won’t see it again.")).toBeVisible();
  await once.getByRole("button", { name: "I’ve saved it" }).click();
  await expect(once).toBeHidden();
  await expect(page.getByText("Calls, last 7 days")).toBeVisible();

  await page.goto(`/app/b/${b.prefix}?card=${k.ref}`);
  await page.getByRole("button", { name: "Add an agent" }).click();
  const pick = page.getByRole("dialog", { name: "Add an agent" });
  await expect(pick.getByText("Can see Payments")).toBeVisible();
  await pick.getByRole("button", { name: /Claude Code · e2e/ }).click();
  await expect(page.getByRole("button", { name: "Remove Claude Code · e2e from this card" })).toBeVisible();
  await page.locator("button.addag[aria-haspopup=dialog]").click(); // closes the picker (the card also has an Add ▸ menu, and People has its own + Add)
  await expect(pick).toBeHidden();
  await page.getByRole("button", { name: "Remove Claude Code · e2e from this card" }).click();
  await expect(page.getByText(`Claude Code · e2e removed from ${k.ref}. It can still see the board.`)).toBeVisible();
  expect((await owner.api.get(`/api/cards/${k.id}/agents`)).json.agents.length).toBe(0);
});

test("1.4.0: Manage agent follows the prototype: owner select for admins, setup from the server address, guide after rotate", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const marek = await invite(browser, owner, ws, "member", { name: "Marek Novak" });
  const ag = await tokenAgent(owner, ws);
  const addr = (await owner.api.get(`/api/workspaces/${ws}/mcp-address`)).json.address as string;
  const page = await owner.page();
  await page.goto(`/app/agents/${ag.slug}`);
  await page.getByText("Setup instructions").click();
  await expect(page.getByRole("region", { name: "Setup" }).or(page.getByLabel("Setup"))).toContainText(`kumiban ${addr}`);
  // Owner: an admin hands the agent to Marek
  await page.getByRole("button", { name: /^Owner: / }).click();
  await page.getByRole("option", { name: "Marek Novak" }).click();
  await page.locator(".mgform").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Agent saved")).toBeVisible();
  expect((await owner.api.get(`/api/agents/${ag.id}`)).json.agent.owner.id).toBe(marek.id);
  await expect(page.getByText(/never more than Marek can see/)).toBeVisible();
  // Rotate, then "Show the setup guide" opens the Connect step with the new token in the snippet
  await page.getByRole("button", { name: "Rotate token" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Rotate token" }).click();
  const once = page.getByRole("dialog", { name: /New token for/ });
  const fresh = (await once.locator(".tokbox code").innerText()).trim();
  await once.getByRole("button", { name: /Show the setup guide/ }).click();
  const wiz = page.getByRole("dialog", { name: "Connect an agent" });
  await expect(wiz.getByText("3 · Connect")).toBeVisible();
  await expect(wiz.getByLabel("Claude Code setup")).toContainText(fresh);
  await expect(wiz.getByText(/What the agent can do/)).toBeVisible();
});

test("1.4.0: a member sees Manage read-only, with the form disabled", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const marek = await invite(browser, owner, ws, "member");
  const ag = await tokenAgent(owner, ws);
  const page = await marek.page();
  await page.goto(`/app/agents/${ag.slug}`);
  await expect(page.getByText("Only the owner or an admin can change this agent.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Owner: / })).toBeDisabled();
});
