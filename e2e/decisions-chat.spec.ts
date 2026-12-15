// SPDX-License-Identifier: FSL-1.1-MIT
// §14 decisions and chat: opening a decision marks it read for me only, Mark as unread works, custom views save per
// person and survive reload; a message to an agent that isn't running stays Sent until it fetches it; refs reach the
// agent only if it can see them; replies come back; only the five notification types exist and mentions follow access.
import { expect, test } from "@playwright/test";
import { board, card, invite, mcp, team, tokenAgent } from "./helpers.ts";

test("decisions: read state per person, Mark as unread, custom views survive reload", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const admin = await invite(browser, owner, ws, "admin");
  const ag = await tokenAgent(owner, ws);
  const m = mcp(owner.ctx.request, ag.token);
  await m.init();
  const q = await m.call("ask_person", { card_id: `PAY-${k.number}`, question: "Which refund window?", options: [{ label: "14 days" }, { label: "30 days" }], wait_seconds: 0 });
  expect(q.error).toBeNull();
  const id = q.out.decision_id as string;
  const unread = async (p: typeof owner) => ((await p.api.get(`/api/workspaces/${ws}/decisions`)).json.decisions as { id: string; unread: boolean }[]).find((d) => d.id === id)?.unread;
  expect(await unread(owner)).toBe(true);
  expect((await owner.api.post(`/api/decisions/${id}/read`, { read: true })).status).toBe(200);
  expect(await unread(owner)).toBe(false);
  expect(await unread(admin)).toBe(true);
  await owner.api.post(`/api/decisions/${id}/read`, { read: false });
  expect(await unread(owner)).toBe(true);
  expect((await owner.api.get(`/api/workspaces/${ws}/decisions/summary`)).json.waiting).toBe(1);

  const view = { name: "Payments open", status: "open", waitingOn: "any", agentId: null, boardId: b.id };
  expect((await owner.api.put(`/api/workspaces/${ws}/decision-views`, { views: [view] })).status).toBe(200);
  expect(((await owner.api.get(`/api/workspaces/${ws}/decisions`)).json.views as { name: string }[]).map((v) => v.name)).toEqual(["Payments open"]);
  expect(((await admin.api.get(`/api/workspaces/${ws}/decisions`)).json.views as { name: string }[]).map((v) => v.name)).not.toContain("Payments open");
  const page = await owner.page();
  await page.goto("/app/decisions");
  await page.reload();
  await expect(page.getByText("Payments open").first()).toBeVisible();
  await expect(page.getByText("Which refund window?").first()).toBeVisible();
});

test("chat: stays Sent until fetched, refs only when visible, the reply comes back and notifies", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const s = await board(owner, ws, "Secret", { prefix: "SEC", visibility: "private" });
  const sk = await card(owner, s.lists[0]!.id, "Acquisition plan");
  const r = await owner.api.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code", boardScope: [b.id] });
  expect(r.status).toBe(201);
  const agentId = r.json.agent.id as string;
  const sent = await owner.api.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Can you look at this?", context: { type: "card", id: k.id }, refs: [{ type: "card", id: sk.id }] });
  expect(sent.status, JSON.stringify(sent.json)).toBe(201);
  expect(sent.json.message.fetched).toBe(false);

  const page = await owner.page();
  await page.goto(`/app/chat?agent=${agentId}`);
  const m = mcp(owner.ctx.request, r.json.token);
  await m.init();
  expect((await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" })).error).toBeNull();
  const got = await m.call("read_messages", {});
  const dm = got.out.direct_messages[0];
  expect(dm.text).toBe("Can you look at this?");
  expect(dm.context.title).toBe("Refund flow");
  expect(JSON.stringify(got.out)).not.toContain("Acquisition");
  await expect.poll(async () => (await owner.api.get(`/api/workspaces/${ws}/chat/${agentId}`)).json.messages[0].fetched).toBe(true);
  expect((await m.call("send_message", { body: "On it.", reply_to: dm.id })).error).toBeNull();
  const conv = (await owner.api.get(`/api/workspaces/${ws}/chat/${agentId}`)).json.messages as { sender: string }[];
  expect(conv.map((x) => x.sender)).toEqual(["user", "agent"]);
  expect(JSON.stringify((await owner.api.get(`/api/workspaces/${ws}/notifications`)).json)).toContain("replied to you");
});

test("notifications: only the five types; a mention notifies only people who can see the board", async ({ browser }) => {
  const { owner, ws } = await team(browser);
  const b = await board(owner, ws, "Payments", { prefix: "PAY" });
  const k = await card(owner, b.lists[0]!.id, "Refund flow");
  const priv = await board(owner, ws, "Secret", { visibility: "private" });
  const marek = await invite(browser, owner, ws, "member", { name: "Marek Novak" });
  const gus = await invite(browser, owner, ws, "guest", { name: "Gus Lind", boardId: priv.id });
  expect((await owner.api.post(`/api/cards/${k.id}/comments`, { body: "@Marek can you check? cc @Gus" })).status).toBe(201);
  await expect.poll(async () => ((await marek.api.get(`/api/workspaces/${ws}/notifications`)).json.notifications as { type: string }[]).map((n) => n.type)).toContain("mention");
  expect((await gus.api.get(`/api/workspaces/${ws}/notifications`)).json.notifications).toEqual([]);
  const types = new Set(((await marek.api.get(`/api/workspaces/${ws}/notifications`)).json.notifications as { type: string }[]).map((n) => n.type));
  for (const t of types) expect(["ask", "answer", "mention", "assign", "reply"]).toContain(t);
});
