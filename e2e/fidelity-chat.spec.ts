// SPDX-License-Identifier: FSL-1.1-MIT
// UI fidelity evidence for the chat panel, board proposals and the Agents page (docs/fidelity/chat.md). Each screen is
// captured twice, from prototype/index.html (opened as a file) and from the app, at 1280×800 in light and dark, into
// test-results/fidelity/chat/<screen>-{proto,app}-{light,dark}.png. It only captures: nothing here compares pixels.
// A screen that can't be reached logs a "fidelity skip:" line, so CI logs show what is missing.
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { APIRequestContext, Browser, Page } from "@playwright/test";
import { board, card, invite, team, tokenAgent } from "./helpers.ts";
import type { Person } from "./helpers.ts";
import { fidelitySkips } from "./fidelity.ts";

const OUT = path.resolve("test-results/fidelity/chat");
const PROTO = `file://${path.resolve("prototype/index.html")}`;
const VIEW = { width: 1280, height: 800 };
const MODES = ["light", "dark"] as const;
type Mode = (typeof MODES)[number];
const BASE = `http://127.0.0.1:${Number(process.env.E2E_PORT || 8101)}`;

async function shot(page: Page, screen: string, who: "proto" | "app", mode: Mode) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.waitForTimeout(450); // let entry animations finish
  await page.screenshot({ path: path.join(OUT, `${screen}-${who}-${mode}.png`), animations: "disabled" });
}
const capture = fidelitySkips("chat");

// an MCP client like helpers.mcp, plus end(): DELETE /mcp ends this session (a takeover needs the first one gone)
function agentClient(r: APIRequestContext, token: string) {
  let sid = "", id = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const res = await r.fetch(`${BASE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, data: { jsonrpc: "2.0", id: ++id, method, params } });
    sid = res.headers()["mcp-session-id"] ?? sid;
    return res.json().catch(() => null) as Promise<{ result?: { isError?: boolean; content: { text: string }[] } } | null>;
  };
  return {
    init: () => rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "e2e" } }),
    call: async (name: string, args: Record<string, unknown> = {}) => {
      const j = await rpc("tools/call", { name, arguments: args });
      const res = j?.result;
      if (!res || res.isError) throw new Error(`${name}: ${res?.content?.[0]?.text ?? "no result"}`);
      return JSON.parse(res.content[0]!.text) as Record<string, unknown> & { proposal_id?: string; direct_messages?: { id: string }[] };
    },
    end: async () => { await r.fetch(`${BASE}/mcp`, { method: "DELETE", headers: { authorization: `Bearer ${token}`, "mcp-session-id": sid } }); sid = ""; },
  };
}
type Agent = ReturnType<typeof agentClient>;

/* ---------------- the prototype: its own sample workspace, driven through its test hook window.__kb ---------------- */
// k = { ui, act, S, render }; W = S.data[S.cur] is the open workspace (agents cc, sp, qa, dx; Ana is "me")
const P = {
  list: "k.ui.chatOpen=true;k.ui.dmOpen=false;k.render()",
  thread: `const W=k.S.data[k.S.cur],n=Date.now(),M=60e3;
    W.dms.cc.push({by:{type:'user',id:'ana'},text:'Can you send me the retry policy draft?',at:n-10*M,refs:[{type:'card',id:'PAY-142'}],ctx:{type:'card',id:'PAY-142'}},
      {by:{type:'agent',id:'cc'},text:'Here is the draft. The PR is https://github.com/northwind/payments/pull/488',at:n-9*M,files:[{name:'retry-policy.pdf',size:182000,type:'application/pdf'}]},
      {by:{type:'user',id:'ana'},text:'Can you check the load test numbers too?',at:n-30e3});
    const a=W.agents.find(x=>x.id==='cc');a.replying=true;a.busySince=n-20e3;a.replyNote='Reading src/webhooks/retry.ts';k.act.dm('cc')`,
  empty: "const W=k.S.data[k.S.cur];W.dms.dx=[];k.act.dm('dx')",
  none: "const W=k.S.data[k.S.cur];W.agents=[];W.dms={};k.ui.chatOpen=true;k.ui.dmOpen=false;k.render()",
  capped: "k.act.dev7('cap')",
  pending: "k.act.dev7p('pending')",
  created: "k.act.dev7p('created')",
  declined: "k.act.dev7p('declined')",
  declineForm: "k.act.dev7p('declineForm')",
  editFirst: "k.act.dev7p('edit')",
  agents: "k.ui.chatOpen=false;history.replaceState(null,'','#agents');k.ui.lastHash='agents';k.ui.view='agents';k.render()",
  agentsCapped: "k.act.dev7('cap');setTimeout(()=>{k.ui.chatOpen=false;history.replaceState(null,'','#agents');k.ui.lastHash='agents';k.ui.view='agents';k.render()},250)",
  agentsEmpty: "const W=k.S.data[k.S.cur];W.agents=[];k.ui.chatOpen=false;history.replaceState(null,'','#agents');k.ui.lastHash='agents';k.ui.view='agents';k.render()",
  agentsNoMatch: "k.ui.chatOpen=false;k.ui.aq='zzz';history.replaceState(null,'','#agents');k.ui.lastHash='agents';k.ui.view='agents';k.render()",
  manage: "k.ui.chatOpen=false;k.act.manageAgent('cc')",
  connect1: "k.ui.chatOpen=false;k.act.connect();k.act.connUrlPick('Claude Code')",
  connect2: "k.ui.chatOpen=false;k.act.connect();k.act.connUrlPick('Claude Code');k.act.connUrlNext()",
  connected: `k.ui.chatOpen=false;k.act.connect();k.act.connUrlPick('Claude Code');k.act.connUrlNext();const W=k.S.data[k.S.cur];
    W.agents.push(Object.assign({},W.agents[0],{id:'zz',name:'Claude Code · Ana',ini:'CC',owner:'ana',auth:'oauth',client:'Claude Code',status:'connected',connectedAt:Date.now()+1000,sessions:[]}));k.render()`,
} as const;
type Screen = keyof typeof P;
// the prototype screen each file is named after (proto and app share the name)
const NAMES: Record<Screen, string> = {
  list: "chat-list", thread: "chat-thread", empty: "chat-empty", none: "chat-none", capped: "chat-capped",
  pending: "proposal-pending", created: "proposal-created", declined: "proposal-declined", declineForm: "proposal-decline-form", editFirst: "proposal-edit",
  agents: "agents", agentsCapped: "agents-capped", agentsEmpty: "agents-empty", agentsNoMatch: "agents-no-match", manage: "agent-manage",
  connect1: "connect-choose", connect2: "connect-steps", connected: "connect-connected",
};

test.describe.configure({ mode: "serial" });
test.setTimeout(900e3);

test("prototype: chat, board proposals, Agents page", async ({ browser }) => {
  for (const mode of MODES) {
    const ctx = await browser.newContext({ viewport: VIEW, colorScheme: mode });
    const page = await ctx.newPage();
    for (const s of Object.keys(P) as Screen[]) {
      await capture(`proto ${s} ${mode}`, async () => {
        // a fresh copy of the sample data for every screen
        await page.goto(`${PROTO}#home`);
        await page.evaluate(() => { try { localStorage.clear(); } catch { /* file:// */ } });
        await page.goto(`${PROTO}#home`);
        await page.reload();
        await page.waitForLoadState("load");
        await page.waitForFunction(() => typeof (window as unknown as { __kb?: unknown }).__kb === "function");
        await page.evaluate((code) => { (window as unknown as { __kb: (f: (k: unknown) => void) => void }).__kb((k) => { new Function("k", code)(k); }); }, P[s]);
        await page.waitForTimeout(700);
        if (["created", "declined"].includes(s)) await page.evaluate(() => document.querySelector(".prop")?.scrollIntoView({ block: "center" }));
        if (s === "thread") await page.waitForTimeout(1300); // waitTick shows the progress line after a second
        await shot(page, NAMES[s], "proto", mode);
      });
    }
    await ctx.close();
  }
});

/* ---------------- the app: the same people, agents and conversations, through the API and MCP ---------------- */
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").toString("base64");

interface Seed { owner: Person; ws: string; cc: { id: string; slug: string; token: string }; sp: { id: string; slug: string }; dx: { id: string; slug: string }; ccLive: Agent; pay: { id: string; lists: { id: string }[] } }
async function seed(browser: Browser): Promise<Seed> {
  const { owner, ws } = await team(browser, "Northwind Labs");
  const marek = await invite(browser, owner, ws, "admin", { name: "Marek Novak" });
  const priya = await invite(browser, owner, ws, "member", { name: "Priya Shah" });
  const pay = await board(owner, ws, "Payments v2", { prefix: "PAY" });
  await board(owner, ws, "Onboarding revamp", { prefix: "ONB" });
  const k1 = await card(owner, pay.lists[1]?.id ?? pay.lists[0]!.id, "Migrate webhook retries to queue-based worker");
  await card(owner, pay.lists[0]!.id, "Support partial refunds on split payments");
  // the prototype's four agents: Claude Code · Marek, Spec writer (Ana's), Test runner (Marek's), Design review (Priya's, Cursor)
  const cc = await tokenAgent(marek, ws, "Claude Code · Marek");
  const sp = await tokenAgent(owner, ws, "Spec writer");
  const qa = await tokenAgent(marek, ws, "Test runner");
  const dxR = await priya.api.post(`/api/workspaces/${ws}/agents`, { name: "Design review", client: "cursor" });
  expect(dxR.status, JSON.stringify(dxR.json)).toBe(201);
  const dx = { id: dxR.json.agent.id as string, slug: dxR.json.agent.slug as string };
  const qaC = agentClient(owner.ctx.request, qa.token);
  await qaC.init();
  await qaC.call("hello", { repo: "northwind/payments", branch: "ci/load-test", task: "PAY-2 · load tests", board_id: "PAY" });

  // Claude Code · Marek and Ana: messages both ways, a card reference, what she was viewing, a file and a link, a session
  // takeover ("Now replying from …"), then a question it is still working on with a progress note
  const say = async (body: string, extra: Record<string, unknown> = {}) => { const r = await owner.api.post(`/api/workspaces/${ws}/chat/${cc.id}/messages`, { body, boardId: pay.id, ...extra }); expect(r.status, JSON.stringify(r.json)).toBeLessThan(300); };
  const m1 = agentClient(owner.ctx.request, cc.token);
  await m1.init();
  await m1.call("hello", { repo: "northwind/payments", branch: "mn/webhook-queue", task: `${k1.ref} · move webhook retries to a queue worker`, board_id: "PAY" });
  await m1.call("set_working", { card_id: k1.ref, note: "Writing the dead-letter page" });
  await m1.call("send_message", { user_id: owner.id, body: `Hi — I'm Marek's Claude Code. I'm paused on ${k1.ref} until the retry strategy is decided. Ask me anything about my cards.` });
  await say("What are you working on right now?");
  const reply = async (m: Agent, body: string, extra: Record<string, unknown> = {}) => {
    const got = await m.call("read_messages", {});
    const last = (got.direct_messages as { id: string }[]).at(-1);
    await m.call("send_message", { body, ...(last ? { reply_to: last.id } : { user_id: owner.id }), ...extra });
  };
  await reply(m1, `${k1.ref}, the webhook retry worker. Dispatch is out of the request path; the scheduler waits on your retry decision. Meanwhile I am writing the dead-letter page.`);
  await say("Can you send me the retry policy draft?", { refs: [{ type: "card", id: k1.id }], context: { type: "card", id: k1.id } });
  await reply(m1, "Here is the draft. The PR is linked below.", { attachments: [{ name: "retry-policy.pdf", mime: "application/pdf", base64: PDF }], links: [{ title: "Webhook retries PR", url: "https://github.com/northwind/payments/pull/488" }] });
  await m1.end();
  const m2 = agentClient(owner.ctx.request, cc.token);
  await m2.init();
  await m2.call("hello", { repo: "northwind/payments", branch: "mn/refund-fees", task: "PAY-3 · partial refunds", board_id: "PAY" });
  await say("Does the dead-letter page need a retry button?");
  await reply(m2, "Yes: one per event, and a bulk retry for the filtered list.");
  await say("Can you check the load test numbers too?");
  await m2.call("read_messages", {});
  await m2.call("reply_progress", { note: "Reading src/webhooks/retry.ts" });

  // Spec writer proposes boards to Ana: one declined, one created, one waiting
  const spC = agentClient(owner.ctx.request, sp.token);
  await spC.init();
  await spC.call("hello", { repo: "northwind/api", task: "API rate limits" });
  const propose = (name: string, prefix: string, repo: string, reason: string, lists = ["To do", "Doing", "Done"]) => spC.call("propose_board", { name, prefix, repo, reason, lists });
  const d1 = await propose("Northwind docs", "DOC", "northwind/docs", "No board is linked to northwind/docs yet.");
  expect((await owner.api.post(`/api/proposals/${d1.proposal_id}/decline`, { note: "Use the Payments v2 board for this." })).status).toBeLessThan(300);
  const d2 = await propose("Mobile app 3.0", "MOB", "northwind/mobile", "No board is linked to northwind/mobile yet.", ["Backlog", "In progress", "Done"]);
  expect((await owner.api.post(`/api/proposals/${d2.proposal_id}/create`, {})).status).toBeLessThan(300);
  await propose("Northwind API", "API", "northwind/api", "No board is linked to northwind/api yet. I’d like one to track the rate-limit work.", ["Backlog", "In progress", "Review", "Done"]);
  return { owner, ws, cc, sp, dx, ccLive: m2, pay };
}

async function appPage(p: Person, mode: Mode) {
  const page = await p.ctx.newPage();
  await page.setViewportSize(VIEW);
  await page.emulateMedia({ colorScheme: mode });
  return page;
}
const go = async (page: Page, url: string) => { await page.goto(url); await page.waitForLoadState("networkidle"); };
// the chat panel remembers it was open; Agents-page screens are taken with it closed, like the prototype's
const noChat = async (page: Page) => { const x = page.locator(".chatp").getByRole("button", { name: "Close chat" }); if (await x.isVisible()) { await x.click(); await page.locator(".chatp").waitFor({ state: "detached" }).catch(() => undefined); } };
const conv = async (page: Page, agentId: string) => { await go(page, `/app/chat/${agentId}`); await page.locator(".chatp .chead").waitFor(); await page.waitForTimeout(300); };
const propIn = async (page: Page, cls: string) => { const el = page.locator(`.prop.${cls}`).first(); await el.waitFor(); await el.scrollIntoViewIfNeeded(); await el.evaluate((e) => e.scrollIntoView({ block: "center" })); };

test("app: chat, board proposals, Agents page", async ({ browser }) => {
  const s = await seed(browser);
  const fresh = await team(browser, "Northwind Labs");
  // the typing bubble shows its progress line after 5 s
  await new Promise((r) => setTimeout(r, 6000));
  for (const mode of MODES) {
    const page = await appPage(s.owner, mode);
    await capture(`app list ${mode}`, async () => { await go(page, "/app/chat"); await page.locator(".chatp .cphead").waitFor(); await shot(page, NAMES.list, "app", mode); });
    await capture(`app thread ${mode}`, async () => { await conv(page, s.cc.slug); await page.locator(".typingrow .waitinfo .w1").waitFor(); await shot(page, NAMES.thread, "app", mode); });
    await capture(`app empty ${mode}`, async () => { await conv(page, s.dx.slug); await page.locator(".chatempty").waitFor(); await shot(page, NAMES.empty, "app", mode); });
    await capture(`app proposal pending ${mode}`, async () => { await conv(page, s.sp.slug); await propIn(page, "pending"); await shot(page, NAMES.pending, "app", mode); });
    await capture(`app proposal created ${mode}`, async () => { await propIn(page, "created"); await shot(page, NAMES.created, "app", mode); });
    await capture(`app proposal declined ${mode}`, async () => { await propIn(page, "declined"); await shot(page, NAMES.declined, "app", mode); });
    await capture(`app proposal decline form ${mode}`, async () => { await propIn(page, "pending"); await page.locator(".prop.pending").getByRole("button", { name: "Decline" }).click(); await page.locator(".propdecl").waitFor(); await shot(page, NAMES.declineForm, "app", mode); await page.locator(".propdecl").getByRole("button", { name: "Cancel" }).click(); });
    await capture(`app proposal edit ${mode}`, async () => { await page.locator(".prop.pending").getByRole("button", { name: "Edit first" }).click(); await page.getByRole("dialog", { name: "New board" }).waitFor(); await shot(page, NAMES.editFirst, "app", mode); await page.getByRole("dialog", { name: "New board" }).getByRole("button", { name: "Cancel" }).click(); });
    await capture(`app agents ${mode}`, async () => { await go(page, "/app/agents"); await noChat(page); await page.locator(".agtbl").waitFor(); await shot(page, NAMES.agents, "app", mode); });
    await capture(`app agents no match ${mode}`, async () => { await page.getByRole("textbox", { name: "Find an agent" }).fill("zzz"); await page.getByText("No agent matches").waitFor(); await shot(page, NAMES.agentsNoMatch, "app", mode); await page.getByRole("textbox", { name: "Find an agent" }).fill(""); });
    await capture(`app manage ${mode}`, async () => { await go(page, `/app/agents/${s.cc.slug}`); await noChat(page); await page.locator(".mghead").waitFor(); await shot(page, NAMES.manage, "app", mode); });
    await capture(`app connect choose ${mode}`, async () => { await go(page, "/app/agents?connect=1"); await page.locator(".gtiles").waitFor(); await shot(page, NAMES.connect1, "app", mode); });
    await capture(`app connect steps ${mode}`, async () => { await page.getByRole("button", { name: "Continue" }).click(); await page.locator(".gsteps").waitFor(); await shot(page, NAMES.connect2, "app", mode); });
    // phone width (390 px): the To row sits above the composer row and doesn't overlap it (checked, not only captured)
    await page.setViewportSize({ width: 390, height: 844 });
    await conv(page, s.cc.slug);
    const toRow = page.locator(".chatp .composer .ansline").last(), cbox = page.locator(".chatp .composer .cbox");
    await expect(toRow).toBeVisible();
    await expect(cbox).toBeVisible();
    const tb = await toRow.boundingBox(), cb = await cbox.boundingBox();
    expect(tb && cb && tb.y + tb.height <= cb.y + 0.5, `To row ${JSON.stringify(tb)} overlaps the composer ${JSON.stringify(cb)}`).toBe(true);
    await capture(`app thread phone ${mode}`, async () => { await shot(page, "chat-thread-phone", "app", mode); });
    await page.setViewportSize(VIEW);
    await page.close();

    const fp = await appPage(fresh.owner, mode);
    await capture(`app none ${mode}`, async () => { await go(fp, "/app/chat"); await fp.getByText("No conversations yet").waitFor(); await shot(fp, NAMES.none, "app", mode); });
    await capture(`app agents empty ${mode}`, async () => { await go(fp, "/app/agents"); await noChat(fp); await fp.getByText("No agents yet").waitFor(); await shot(fp, NAMES.agentsEmpty, "app", mode); });
    await fp.close();
  }

  // the spending limit (SPEC §11d item 6): Claude Code reports it with a reset time and a note
  const at = new Date(Date.now() + 5 * 3600e3 + 37 * 60e3);
  await s.ccLive.call("report_limit", { resets_at: at.toISOString(), note: "Daily budget of $20 used" });
  for (const mode of MODES) {
    const page = await appPage(s.owner, mode);
    await capture(`app capped ${mode}`, async () => { await go(page, "/app/agents"); await page.locator(".agtbl .capchip").first().waitFor(); await page.locator(".agtbl tr", { hasText: "Claude Code · Marek" }).getByRole("button", { name: "Message" }).click(); await page.locator(".chatp .offnote").waitFor(); await shot(page, NAMES.capped, "app", mode); });
    await capture(`app agents capped ${mode}`, async () => { await page.getByRole("button", { name: "Close chat" }).click(); await page.locator(".agtbl .capchip").waitFor(); await shot(page, NAMES.agentsCapped, "app", mode); });
    await page.close();
  }
  // last, because each run adds an agent: the token path, its first call, and the box turns green
  for (const mode of MODES) {
    const page = await appPage(s.owner, mode);
    await capture(`app connect connected ${mode}`, async () => {
      await go(page, "/app/agents?connect=1"); await page.locator(".gtiles").waitFor();
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("button", { name: "use a token instead" }).click();
      await page.getByRole("radiogroup", { name: "Coding agents" }).getByRole("radio", { name: /Claude Code/ }).click();
      await page.getByRole("textbox", { name: "Name" }).fill(`Claude Code · token ${mode}`);
      await page.getByRole("button", { name: "Create and get token" }).click();
      const token = (await page.locator(".wztok code").innerText()).trim();
      const c = agentClient(s.owner.ctx.request, token);
      await c.init();
      await c.call("list_my_cards", {});
      await page.locator(".connlive.ok").waitFor({ timeout: 20e3 });
      await shot(page, NAMES.connected, "app", mode);
    });
    await page.close();
  }
});
