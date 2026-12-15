// SPDX-License-Identifier: FSL-1.1-MIT
// UI fidelity evidence for the app shell, Home, Decisions, the signed-out pages and the shared primitives
// (docs/fidelity/shell.md). Each screen is captured twice, from prototype/index.html (opened as a file) and from the
// app, at 1280×800 in light and dark, into test-results/fidelity/shell/<screen>-{proto,app}-{light,dark}.png.
// It only captures: nothing here compares pixels, and a screen that can't be reached is logged and skipped.
import path from "node:path";
import { test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { api, card, context, invite, mcp, PASSWORD, team, tokenAgent, uniq } from "./helpers.ts";
import { fidelitySkips } from "./fidelity.ts";
import type { Person } from "./helpers.ts";

const OUT = path.resolve("test-results/fidelity/shell");
const PROTO = `file://${path.resolve("prototype/index.html")}`;
const VIEW = { width: 1280, height: 800 };
const MODES = ["light", "dark"] as const;
type Mode = (typeof MODES)[number];

async function shot(page: Page, screen: string, who: "proto" | "app", mode: Mode) {
  await page.waitForTimeout(400); // let entry animations finish
  await page.screenshot({ path: path.join(OUT, `${screen}-${who}-${mode}.png`), animations: "disabled" });
}
const capture = fidelitySkips("shell");

// The prototype's own sample workspace (prototype/index.html seed(): boards, cards, agents, decisions), rebuilt through
// the public API and MCP so each app screenshot shows the same content as its prototype pair. Card numbers start at 1
// (the prototype's PAY-142 is PAY-n here) and ages are "now": the API can't backdate. Seeding problems are logged, not
// fatal: this spec only captures.
const BOARDS = [
  { key: "pay", name: "Payments v2", prefix: "PAY", color: "#3343B8", star: true, visibility: "workspace" },
  { key: "onb", name: "Onboarding revamp", prefix: "ONB", color: "#0F766E", star: true, visibility: "workspace" },
  { key: "sec", name: "Q1 security audit", prefix: "SEC", color: "#B45309", star: false, visibility: "private" },
  { key: "inf", name: "Infra cost review", prefix: "INF", color: "#475569", star: false, visibility: "private" },
  { key: "mob", name: "Mobile app 3.0", prefix: "MOB", color: "#7C3AED", star: false, visibility: "workspace" },
] as const;
type BoardKey = (typeof BOARDS)[number]["key"];
// [board, list index, title]
const CARDS: [BoardKey, number, string][] = [
  ["pay", 0, "Support partial refunds on split payments"], ["pay", 0, "Receipt email redesign"], ["pay", 0, "Payout reconciliation job"],
  ["pay", 1, "Migrate webhook retries to queue-based worker"], ["pay", 1, "Checkout: saved cards list"], ["pay", 1, "Rotate PSP API keys without downtime"],
  ["pay", 2, "3-D Secure challenge modal"], ["pay", 2, "Idempotency keys on /charges"], ["pay", 3, "Currency rounding per ISO 4217"],
  ["onb", 1, "Self-serve workspace setup wizard"], ["onb", 0, "Invite teammates and their agents"],
  ["sec", 0, "Review agent permission scopes"], ["inf", 0, "Right-size staging database"], ["mob", 1, "Offline mode for order list"],
];
const UP_COST = [{ key: "up", name: "Upside" }, { key: "cost", name: "Cost" }];
type Ask = { agent: "cc" | "sp" | "dx" | "qa"; card: string; to?: "marek"; question: string; context?: string; blocks?: Record<string, unknown>[]; columns?: { key: string; name: string }[]; options?: { label: string; values?: Record<string, string>; recommended?: boolean }[]; answer?: string };
// oldest first, so the newest ("Card declined…") tops the list as in the prototype
const ASKS: Ask[] = [
  { agent: "cc", card: "Checkout: saved cards list", question: "Do saved cards need re-verification after a year?", context: "The checkout spec does not say how long a saved card stays valid without a new 3-D Secure check.", columns: UP_COST,
    options: [{ label: "Re-verify after 12 months", values: { up: "Safest", cost: "More friction" } }, { label: "Never re-verify", values: { up: "Smoothest", cost: "May break PSD2 rules" } }], answer: "A" },
  { agent: "qa", card: "Migrate webhook retries to queue-based worker", to: "marek", question: "Load test target: 2k or 5k events per second?", context: "The checklist says 2k events/s. Black Friday peak last year was 3.1k/s, so 2k may not be enough headroom.",
    options: [{ label: "2k events/s, as written" }, { label: "5k events/s", recommended: true }] },
  { agent: "cc", card: "Rotate PSP API keys without downtime", to: "marek", question: "OK to schedule a 2-minute maintenance window Sunday 03:00?", context: "Dual-key overlap covers most calls, but the payout endpoint needs a restart. Sunday 03:00 UTC has the lowest traffic of the week (0.4% of peak)." },
  { agent: "sp", card: "Support partial refunds on split payments", question: "Partial refunds: refund fees proportionally, or keep them?", context: "The refund policy doc (section 4.2) is silent on split payments. This changes the API response shape, so I want to settle it before writing the spec.",
    blocks: [{ type: "table", title: "What a merchant gets back on a €100 order, €40 refunded", cols: ["", "Refund fees proportionally", "Keep fees"], rows: [["Refund to shopper", "€40.00", "€40.00"], ["Fee returned to merchant", "€0.58", "€0.00"], ["Our cost per month (est.)", "~€3,100", "€0"]] },
      { type: "text", md: "- Full refunds already return the fee, so **A** keeps behaviour consistent.\n- **B** needs a line in the docs explaining why partial refunds differ." }],
    columns: UP_COST, options: [{ label: "Refund fees proportionally", values: { up: "Fair to merchants, matches full-refund behaviour", cost: "We absorb ~0.3% of refunded volume" }, recommended: true }, { label: "Keep fees", values: { up: "No revenue impact", cost: "Likely support tickets" } }] },
  { agent: "cc", card: "Migrate webhook retries to queue-based worker", question: "How long should failed events stay in the dead-letter list?", context: "Dead-lettered events take about 3 KB each. At today's failure rate that is roughly 40 MB a week. Support asked to be able to replay events from the last month.",
    columns: UP_COST, options: [{ label: "7 days", values: { up: "Small table", cost: "Support can't replay older events" } }, { label: "30 days", values: { up: "Covers support's replay window", cost: "~160 MB" }, recommended: true }] },
  { agent: "dx", card: "3-D Secure challenge modal", question: "Mobile 3-D Secure modal: layout A or B?", context: "Both pass contrast and touch-target checks. The difference is how much room the bank's challenge frame gets on a small phone.",
    blocks: [{ type: "table", title: "Measured on a 375 px phone", cols: ["", "A", "B"], rows: [["Bank frame height", "100%", "62%"], ["Needs scrolling on long challenges", "No", "Sometimes"], ["Order total visible", "No", "Yes"]] }],
    options: [{ label: "Bank frame full height", recommended: true }, { label: "Order summary on top" }] },
  { agent: "cc", card: "Migrate webhook retries to queue-based worker", question: "Which retry strategy should the new webhook worker use?",
    context: "Retries now run on the queue worker (commit `a41f9c2`). The spec says **retry until success**, but some merchant endpoints stay down for hours, so retrying forever would build a backlog. I need a policy before writing the scheduler. Everything else on this card continues in parallel.",
    blocks: [{ type: "metrics", items: [{ value: "14%", label: "endpoints down > 6h", note: "last 30 days" }, { value: "38 min", label: "median outage" }, { value: "1.2M", label: "webhook events / day" }] }],
    columns: UP_COST, options: [{ label: "Capped exponential backoff, 24h", values: { up: "Recovers 95% of outages", cost: "Dead-letter list to maintain" }, recommended: true }, { label: "Retry until success", values: { up: "Matches the spec", cost: "Unbounded backlog" } }] },
  { agent: "cc", card: "3-D Secure challenge modal", question: "Card declined: show the message under the field, or as a full-screen error?",
    context: "The design covers the happy path only. A decline happens on about 4% of payments, and the shopper usually just needs to fix one field. I'm building the 3-D Secure modal now and need this before I wire up errors.",
    blocks: [{ type: "text", md: "- **A** keeps the shopper's typed details and points at the field to fix.\n- **B** is clearer for hard declines (stolen card, blocked), but they then start over." }],
    columns: UP_COST, options: [{ label: "Inline, under the field", values: { up: "Quick to fix, nothing lost", cost: "Easy to miss on small screens" }, recommended: true }, { label: "Full-screen error", values: { up: "Impossible to miss", cost: "Shopper starts over" } }] },
];
const AGENTS = { cc: "Claude Code · Marek", sp: "Spec writer", qa: "Test runner", dx: "Design review" } as const;

async function seedLikePrototype(browser: Browser, owner: Person, ws: string): Promise<string> {
  const warn = (what: string, r: { status: number; json: unknown }) => { if (r.status >= 300) console.warn(`fidelity-shell seed: ${what} → ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`); };
  let marek: Person | null = null;
  try { marek = await invite(browser, owner, ws, "member", { name: "Marek Novak" }); await invite(browser, owner, ws, "member", { name: "Priya Shah" }); } catch (e) { console.warn(`fidelity-shell seed: invite: ${String(e).slice(0, 200)}`); }
  const lists: Partial<Record<BoardKey, string[]>> = {};
  for (const b of BOARDS) {
    const r = await owner.api.post(`/api/workspaces/${ws}/boards`, { name: b.name, prefix: b.prefix, color: b.color, visibility: b.visibility, template: "blank" });
    warn(`board ${b.name}`, r);
    if (r.status >= 300) continue;
    const id = r.json.board.id as string;
    lists[b.key] = ((await owner.api.get(`/api/boards/${id}`)).json.lists as { id: string }[]).map((l) => l.id);
    if (b.star) warn(`star ${b.name}`, await owner.api.put(`/api/boards/${id}/star`, {}));
  }
  const refs: Record<string, string> = {};
  for (const [b, li, title] of CARDS) {
    const ls = lists[b];
    if (!ls?.length) continue;
    try { refs[title] = (await card(owner, ls[Math.min(li, ls.length - 1)]!, title)).ref; } catch (e) { console.warn(`fidelity-shell seed: card ${title}: ${String(e).slice(0, 200)}`); }
  }
  const agents: Partial<Record<keyof typeof AGENTS, ReturnType<typeof mcp>>> = {};
  for (const [k, name] of Object.entries(AGENTS) as [keyof typeof AGENTS, string][]) {
    try { const a = await tokenAgent(owner, ws, name); const m = mcp(owner.ctx.request, a.token); await m.init(); agents[k] = m; } catch (e) { console.warn(`fidelity-shell seed: agent ${name}: ${String(e).slice(0, 200)}`); }
  }
  // the agents working right now (tile line "… is working here"); Design review stays offline as in the prototype
  for (const [k, title] of [["cc", "Migrate webhook retries to queue-based worker"], ["qa", "Checkout: saved cards list"], ["sp", "Support partial refunds on split payments"]] as const) {
    const m = agents[k];
    if (m && refs[title]) { const r = await m.call("set_working", { card_id: refs[title], note: "Working on it" }).catch((e) => ({ error: String(e) })); if (r.error) console.warn(`fidelity-shell seed: set_working: ${r.error.slice(0, 200)}`); }
  }
  for (const a of ASKS) {
    const m = agents[a.agent];
    if (!m || !refs[a.card]) continue;
    const args: Record<string, unknown> = { card_id: refs[a.card], question: a.question, wait_seconds: 0 };
    if (a.to && marek) args.to = marek.id;
    for (const k of ["context", "blocks", "columns", "options"] as const) if (a[k]) args[k] = a[k];
    const r = await m.call("ask_person", args).catch((e) => ({ error: String(e), out: null }));
    if (r.error) { console.warn(`fidelity-shell seed: ask "${a.question}": ${r.error.slice(0, 200)}`); continue; }
    const did = (r.out as { decision_id?: string; decision?: { id?: string } } | null);
    const decisionId = did?.decision_id ?? did?.decision?.id;
    if (a.answer && decisionId) warn(`answer ${a.question}`, await owner.api.post(`/api/decisions/${decisionId}/answer`, { option: a.answer }));
  }
  // the decision's short address (1.3.2: never a uuid)
  const decs = (await owner.api.get(`/api/workspaces/${ws}/decisions`)).json as { decisions?: { id: string; number: number | null; title: string }[] };
  const d = decs.decisions?.find((x) => x.title.startsWith("Card declined")) ?? decs.decisions?.[0];
  return d?.number ? `D-${d.number}` : "";
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300e3);

test("prototype: shell, Home, Decisions, signed-out pages", async ({ browser }) => {
  for (const mode of MODES) {
    const ctx = await browser.newContext({ viewport: VIEW, colorScheme: mode });
    const page = await ctx.newPage();
    const go = async (hash: string) => { await page.goto(`${PROTO}#${hash}`); await page.waitForLoadState("load"); await page.waitForTimeout(300); };
    await capture(`proto home ${mode}`, async () => { await go("home"); await shot(page, "home", "proto", mode); });
    await capture(`proto account menu ${mode}`, async () => { await go("home"); await page.locator("[data-a=pop][data-v=user]").first().click(); await shot(page, "account-menu", "proto", mode); });
    await capture(`proto workspace menu ${mode}`, async () => { await go("home"); await page.locator(".wsbtn").first().click(); await shot(page, "workspace-menu", "proto", mode); });
    await capture(`proto decisions ${mode}`, async () => { await go("decisions"); await shot(page, "decisions", "proto", mode); });
    await capture(`proto decision ${mode}`, async () => { await go("decisions"); await page.locator(".drow").first().click(); await shot(page, "decision", "proto", mode); });
    await capture(`proto sidebar hidden ${mode}`, async () => { await go("home"); await page.locator(".top [data-a=side]").first().click(); await shot(page, "sidebar-hidden", "proto", mode); await page.locator(".top [data-a=side]").first().click(); });
    for (const r of ["signin", "signup", "verify", "forgot", "reset", "invite", "welcome"]) {
      await capture(`proto ${r} ${mode}`, async () => { await go(r); await shot(page, r, "proto", mode); });
    }
    await ctx.close();
  }
});

test("app: shell, Home, Decisions, signed-out pages", async ({ browser }) => {
  const { owner, ws } = await team(browser, "Northwind Labs");
  const decId = await seedLikePrototype(browser, owner, ws);
  // an invitation that is never accepted, and a signed-up person who hasn't verified yet (check-email, welcome)
  const invEmail = `${uniq("sam")}@example.test`;
  await owner.api.post(`/api/workspaces/${ws}/invitations`, { email: invEmail, role: "member" });
  const fresh = await context(browser);
  await api(fresh.request).post("/api/auth/signup", { name: "Sam Lee", email: `${uniq("sam")}@example.test`, password: PASSWORD });
  const anon = await context(browser);

  for (const mode of MODES) {
    const page = await owner.ctx.newPage();
    await page.setViewportSize(VIEW);
    await page.emulateMedia({ colorScheme: mode });
    const go = async (p: string) => { await page.goto(p); await page.waitForLoadState("networkidle"); };
    await capture(`app home ${mode}`, async () => { await go("/app"); await shot(page, "home", "app", mode); });
    await capture(`app account menu ${mode}`, async () => { await go("/app"); await page.getByRole("button", { name: /Account menu for/ }).click(); await shot(page, "account-menu", "app", mode); });
    await capture(`app workspace menu ${mode}`, async () => { await go("/app"); await page.getByRole("button", { name: /Switch workspace/ }).click(); await shot(page, "workspace-menu", "app", mode); });
    await capture(`app decisions ${mode}`, async () => { await go("/app/decisions"); await shot(page, "decisions", "app", mode); });
    await capture(`app decision ${mode}`, async () => { await go(`/app/decisions/${decId}`); await shot(page, "decision", "app", mode); });
    await capture(`app sidebar hidden ${mode}`, async () => { await go("/app"); await page.getByRole("button", { name: "Hide sidebar" }).click(); await shot(page, "sidebar-hidden", "app", mode); await page.getByRole("button", { name: "Show sidebar" }).click(); });
    await capture(`app onboarding ${mode}`, async () => { await go("/app?onboarding=2"); await shot(page, "onboarding", "app", mode); });
    await page.close();

    const out = await anon.newPage();
    await out.setViewportSize(VIEW);
    await out.emulateMedia({ colorScheme: mode });
    for (const [screen, p] of [["signin", "/signin"], ["signup", "/signup"], ["forgot", "/forgot"], ["reset", "/reset?token=fidelity-sample"], ["invite", "/invite/fidelity-sample"]] as const) {
      await capture(`app ${screen} ${mode}`, async () => { await out.goto(p); await out.waitForLoadState("networkidle"); await shot(out, screen, "app", mode); });
    }
    await out.close();

    const nw = await fresh.newPage();
    await nw.setViewportSize(VIEW);
    await nw.emulateMedia({ colorScheme: mode });
    await capture(`app verify ${mode}`, async () => { await nw.goto("/check-email"); await nw.waitForLoadState("networkidle"); await shot(nw, "verify", "app", mode); });
    await capture(`app welcome ${mode}`, async () => { await nw.goto("/welcome"); await nw.waitForLoadState("networkidle"); await shot(nw, "welcome", "app", mode); });
    await nw.close();
  }
  await fresh.close();
  await anon.close();
});
