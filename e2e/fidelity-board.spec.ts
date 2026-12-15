// SPDX-License-Identifier: FSL-1.1-MIT
// §11d fidelity pass, board area (docs/fidelity/board.md): screenshots of the board view, its menus, drag and drop,
// the card detail and the labels UI, once from the prototype (prototype/index.html over file://) and once from the app,
// at 1280×800 in light and dark. CI uploads test-results/fidelity/** as the `fidelity-board` artifact for a person to
// compare side by side. Nothing here asserts on pixels: a screen that can't be reached is noted and skipped, so the
// rest still get captured. The prototype's web fonts are blocked: no request leaves the machine except to the app.
import { test } from "@playwright/test";
import type { Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import type { Browser } from "@playwright/test";
import { BASE, invite, mcp, team, tokenAgent } from "./helpers.ts";
import { fidelitySkips } from "./fidelity.ts";
import type { Person } from "./helpers.ts";

const PROTO = pathToFileURL(path.resolve("prototype/index.html")).href;
const OUT = "test-results/fidelity/board";
const VIEW = { width: 1280, height: 800 };
type Mode = "light" | "dark";
type Shot = { name: string; proto: (p: Page) => Promise<void>; app: (p: Page) => Promise<void> };

// the prototype's script is one block, so its state (ui, S, act) isn't reachable from outside: screens are opened by
// clicking its own controls, and persistent state (an empty board) is edited in its localStorage and reloaded
const PKEY = "kumiban-demo-v1";
const click = (sel: string) => async (p: Page) => { await p.locator(sel).first().click(); await p.waitForTimeout(350); };

const soft = fidelitySkips("board");
const offline = async (p: Page) => { await p.route(/^https?:\/\//, (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.abort())); };
const drag = async (p: Page, sel: string) => {
  const box = await p.locator(sel).first().boundingBox();
  if (!box) throw new Error(`nothing to drag at ${sel}`);
  await p.mouse.move(box.x + 30, box.y + 14);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(box.x + 30 + i * 20, box.y + 14 + i * 12);
  await p.waitForTimeout(250);
};

// The prototype's demo (seedNW): workspace Northwind Labs, people Ana (you), Marek, Priya and Lena (guest on Payments),
// agents Claude Code · Marek, Spec writer, Test runner and Design review, boards in the sidebar, and Payments v2 with its
// lists, labels and cards: owners, agents, due dates, priority, checklists, open decisions, and PAY-142 with a
// description, two checklists, two attachments, a comment from Marek and activity. Card numbers start at 1 in the app,
// so the refs differ from the prototype's PAY-1xx; nothing else should.
type Lst = { id: string; name: string };
type Lbl = { id: string; name: string; color: string };
const LABELS = [["Backend", "#3343B8"], ["Frontend", "#0F766E"], ["Security", "#BE123C"], ["UX", "#7C3AED"], ["Ops", "#475569"]] as const;
const AGENTS = { cc: "Claude Code · Marek", sp: "Spec writer", qa: "Test runner", dx: "Design review" } as const;
type Ag = keyof typeof AGENTS;
type Who = "ana" | "marek" | "priya";
type Seed = { col: string; title: string; labels: string[]; owner: Who; agents: Ag[]; due?: string; pri?: "high" | "urgent"; desc?: string; done?: boolean;
  checklists?: [string, [string, boolean][]][]; asks?: [Ag, Who, string, string[]][] };
// the prototype's context for its first decision on PAY-142, as plain text
const CONTEXT = "Retries now run on the queue worker (commit a41f9c2). The spec says retry until success, but some merchant endpoints stay down for hours, so retrying forever would build a backlog. I need a policy before writing the scheduler. Everything else on this card continues in parallel.";
const CARDS: Seed[] = [
  { col: "Backlog", title: "Support partial refunds on split payments", labels: ["Backend"], owner: "ana", agents: ["sp"], due: "2026-12-16", desc: "Merchants need to refund one leg of a split payment without voiding the rest.",
    checklists: [["Checklist", [["Acceptance criteria", false], ["Fee handling rules", false], ["API design", false]]]], asks: [["sp", "ana", "Partial refunds: refund fees proportionally, or keep them?", ["Refund proportionally", "Keep the fees"]]] },
  { col: "Backlog", title: "Receipt email redesign", labels: ["UX"], owner: "priya", agents: ["dx"] },
  { col: "Backlog", title: "Payout reconciliation job", labels: ["Backend", "Ops"], owner: "marek", agents: ["cc"] },
  { col: "In progress", title: "Migrate webhook retries to queue-based worker", labels: ["Backend"], pri: "high", owner: "ana", agents: ["cc", "qa"], due: "2026-12-10",
    desc: "Move retry logic out of the request path into the job queue so failed merchant webhooks don't block checkout. Retries must be observable and replayable.",
    checklists: [["Plan", [["Add retry job type to queue", true], ["Move dispatch out of request path", true], ["Dead-letter list for failed events", true], ["Retry scheduler", false], ["Load test at 2k events/s", false]]],
      ["Before merge", [["Dead-letter page behind flag on", true], ["Runbook updated", false], ["Marek reviews PR #488", false]]]],
    asks: [["cc", "marek", "Use Redis streams or the existing Postgres queue?", ["Redis streams", "Postgres queue"]],
      ["cc", "ana", "How long should failed events stay in the dead-letter list?", ["30 days", "90 days"]], ["qa", "marek", "Load test target: 2k or 5k events per second?", ["2k events/s", "5k events/s"]],
      // asked last so it is the newest of Ana's and opens expanded, as in the prototype
      ["cc", "ana", "Which retry strategy should the new webhook worker use?", ["Exponential, cap 8 over 24h", "Fixed 5 min for 3 days", "Hybrid + email merchant after 1h"]]] },
  { col: "In progress", title: "Checkout: saved cards list", labels: ["Frontend"], owner: "marek", agents: ["cc", "qa"], due: "2026-12-11",
    checklists: [["Checklist", [["List component", true], ["Delete card flow", false], ["Tests", false]]]] },
  { col: "In progress", title: "Rotate PSP API keys without downtime", labels: ["Security"], pri: "urgent", owner: "marek", agents: ["cc"], due: "2026-12-05", desc: "Rotate payment-provider keys using dual-key overlap.",
    checklists: [["Checklist", [["Dual-key support", true], ["Schedule rotation", false]]]], asks: [["cc", "marek", "OK to schedule a 2-minute maintenance window Sunday 03:00?", ["Yes, Sunday 03:00", "Pick another time"]]] },
  { col: "Review", title: "3-D Secure challenge modal", labels: ["Frontend", "UX"], owner: "ana", agents: ["dx"], due: "2026-12-09",
    checklists: [["Checklist", [["Desktop layout", true], ["Pick mobile layout", false]]]],
    asks: [["dx", "ana", "Mobile 3-D Secure modal: layout A or B?", ["Layout A", "Layout B"]], ["dx", "ana", "Card declined: show the message under the field, or as a full-screen error?", ["Under the field", "Full-screen error"]]] },
  { col: "Review", title: "Idempotency keys on /charges", labels: ["Backend"], owner: "marek", agents: ["qa"] },
  { col: "Done", title: "Currency rounding per ISO 4217", labels: ["Backend"], owner: "ana", agents: ["cc"], done: true },
];

async function ok<T>(what: string, r: Promise<{ status: number; json: T }>) {
  const x = await r;
  if (x.status >= 300) throw new Error(`${what}: ${x.status} ${JSON.stringify(x.json).slice(0, 200)}`);
  return x.json;
}
async function setLists(p: Person, boardId: string, names: string[], wip: Record<string, number> = {}) {
  const have = ((await p.api.get(`/api/boards/${boardId}`)).json.lists as Lst[]);
  const out: Lst[] = [];
  for (const [i, name] of names.entries()) {
    const l = have[i];
    if (l) { await ok("rename list", p.api.patch(`/api/lists/${l.id}`, { name, ...(wip[name] ? { wipLimit: wip[name] } : {}) })); out.push({ id: l.id, name }); }
    else { const n = (await ok("add list", p.api.post(`/api/boards/${boardId}/lists`, { name }))) as { list: Lst }; if (wip[name]) await p.api.patch(`/api/lists/${n.list.id}`, { wipLimit: wip[name] }); out.push({ id: n.list.id, name }); }
  }
  for (const l of have.slice(names.length)) await p.api.patch(`/api/lists/${l.id}`, { archived: true });
  return out;
}
async function newBoard(p: Person, ws: string, name: string, prefix: string, color: string, o: { visibility?: "private"; star?: boolean } = {}) {
  const r = (await ok("board", p.api.post(`/api/workspaces/${ws}/boards`, { name, prefix, color, template: "blank", ...(o.visibility ? { visibility: o.visibility } : {}) }))) as { board: { id: string } };
  if (o.star) await p.api.put(`/api/boards/${r.board.id}/star`);
  return r.board.id;
}
async function attach(p: Person, cardId: string, fileName: string, mime: string, bytes: Buffer) {
  const s = (await ok("attachment", p.api.post(`/api/cards/${cardId}/attachments`, { fileName, mime, size: bytes.byteLength }))) as { attachment: { id: string }; upload: { url: string } };
  const url = s.upload.url.startsWith("http") ? s.upload.url : `${BASE}${s.upload.url}`;
  await p.ctx.request.fetch(url, { method: "PUT", headers: { origin: BASE, "content-type": mime }, data: bytes });
  await ok("complete", p.api.post(`/api/attachments/${s.attachment.id}/complete`));
}

async function seedDemo(browser: Browser) {
  const { owner, ws } = await team(browser, "Northwind Labs");
  const people: Record<Who, Person> = { ana: owner, marek: owner, priya: owner };
  // the new workspace's starter board isn't in the prototype's demo
  for (const sb of ((await owner.api.get(`/api/workspaces/${ws}/boards`)).json.boards ?? []) as { id: string }[]) await owner.api.patch(`/api/boards/${sb.id}`, { archived: true });
  const pay = await newBoard(owner, ws, "Payments v2", "PAY", "#3343B8", { star: true });
  await newBoard(owner, ws, "Onboarding revamp", "ONB", "#0F766E", { star: true });
  await newBoard(owner, ws, "Q1 security audit", "SEC", "#B45309", { visibility: "private" });
  await newBoard(owner, ws, "Infra cost review", "INF", "#475569", { visibility: "private" });
  await newBoard(owner, ws, "Mobile app 3.0", "MOB", "#7C3AED");
  people.marek = await invite(browser, owner, ws, "admin", { name: "Marek Novak" });
  people.priya = await invite(browser, owner, ws, "member", { name: "Priya Shah" });
  await invite(browser, owner, ws, "guest", { name: "Lena Fischer", boardId: pay });
  const lists = await setLists(owner, pay, ["Backlog", "In progress", "Review", "Done"], { "In progress": 4 });
  // the board's labels become the prototype's five
  const have = ((await owner.api.get(`/api/boards/${pay}`)).json.labels as Lbl[]);
  const labels: Record<string, string> = {};
  for (const [i, [name, color]] of LABELS.entries()) {
    const l = have[i];
    if (l) { await ok("label", owner.api.patch(`/api/labels/${l.id}`, { name, color })); labels[name] = l.id; }
    else labels[name] = ((await ok("label", owner.api.post(`/api/boards/${pay}/labels`, { name, color }))) as { label: Lbl }).label.id;
  }
  for (const l of have.slice(LABELS.length)) await owner.api.del(`/api/labels/${l.id}`);
  const agents = {} as Record<Ag, { id: string; m: ReturnType<typeof mcp> }>;
  for (const key of Object.keys(AGENTS) as Ag[]) {
    const a = await tokenAgent(owner, ws, AGENTS[key]);
    const m = mcp(owner.ctx.request, a.token);
    await m.init();
    agents[key] = { id: a.id, m };
  }
  const ids: string[] = [];
  for (const c of CARDS) {
    const listId = lists.find((l) => l.name === c.col)!.id;
    const k = (await ok("card", owner.api.post(`/api/lists/${listId}/cards`, { title: c.title }))) as { card: { id: string; ref: string } };
    const id = k.card.id;
    ids.push(id);
    await ok("card fields", owner.api.patch(`/api/cards/${id}`, { labelIds: c.labels.map((n) => labels[n]), ownerId: people[c.owner].id, ...(c.due ? { dueDate: c.due } : {}), ...(c.pri ? { priority: c.pri } : {}), ...(c.desc ? { description: c.desc } : {}), ...(c.done ? { done: true } : {}) }));
    for (const a of c.agents) await owner.api.put(`/api/cards/${id}/agents/${agents[a].id}`);
    for (const [title, items] of c.checklists ?? []) {
      const cl = ((await ok("checklist", owner.api.post(`/api/cards/${id}/checklists`, { title }))) as { checklist: { id: string } }).checklist;
      for (const [text, done] of items) {
        const it = ((await ok("item", owner.api.post(`/api/checklists/${cl.id}/items`, { text }))) as { item: { id: string } }).item;
        if (done) await owner.api.patch(`/api/checklist-items/${it.id}`, { done: true });
      }
    }
    for (const [a, to, question, options] of c.asks ?? []) {
      const r = await agents[a].m.call("ask_person", { card_id: k.card.ref, question, to: people[to].name, ...(question.startsWith("Which retry strategy") ? { context: CONTEXT } : {}), options: options.map((label, i) => ({ label, ...(i === 0 ? { recommended: true } : {}) })), wait_seconds: 0 });
      if (r.error) console.log(`fidelity seed: ask_person on ${c.title}: ${r.error}`);
    }
  }
  const main = ids[3]!;
  // Marek already chose the Postgres queue (the prototype's answered decision on PAY-142)
  const answered = ((await owner.api.get(`/api/cards/${main}/decisions`)).json.decisions ?? []) as { id: string; title: string }[];
  const pg = answered.find((x) => x.title.startsWith("Use Redis streams"));
  if (pg) await people.marek.api.post(`/api/decisions/${pg.id}/answer`, { option: "B" });
  await ok("comment", people.marek.api.post(`/api/cards/${main}/comments`, { body: "Branch is mn/webhook-queue, draft PR #488." }));
  await ok("comment", people.marek.api.post(`/api/cards/${main}/comments`, { body: "@Ana your call on the customer-facing side." }));
  await attach(owner, main, "retry-timeline.png", "image/png", fs.readFileSync("design/brand/png/icon-192.png"));
  await attach(owner, main, "worker.diff", "text/plain", Buffer.from("--- a/worker.ts\n+++ b/worker.ts\n@@ -1 +1 @@\n-retryForever(event)\n+scheduleRetry(event, attempt)\n"));
  // the empty board for the last screen: the prototype's Payments v2 with its cards removed
  const emptyBoard = async () => {
    const id = await newBoard(owner, ws, "Payments v2", "PAE", "#3343B8");
    await setLists(owner, id, ["Backlog", "In progress", "Review", "Done"]);
    return { id, prefix: "PAE" };
  };
  const mainRef = ((await owner.api.get(`/api/cards/${main}`)).json as { card: { ref: string } }).card.ref;
  return { owner, ws, b: { id: pay, prefix: "PAY" }, k: { id: main, ref: mainRef }, emptyBoard };
}

// a control that never becomes clickable skips that screen after 10 s instead of holding the whole test
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });
// a retry would double the run and the e2e job has 20 minutes; a skipped screen is already noted, not retried
test.describe.configure({ retries: 0 });

for (const mode of ["light", "dark"] as Mode[]) {
  test(`fidelity board: prototype and app screens (${mode})`, async ({ browser }) => {
    test.setTimeout(300e3);
    // ---- the app, seeded with the prototype's own demo (seedNW in prototype/index.html) ----
    const { owner, ws, b, k, emptyBoard } = await seedDemo(browser);
    await owner.api.patch("/api/me", { theme: mode });

    const app = await owner.page();
    await app.setViewportSize(VIEW);
    await app.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
    await offline(app);
    const appBoard = async (prefix = b.prefix) => { await app.goto(`/app/b/${prefix}`); await app.locator(".card, .colm").first().waitFor({ timeout: 15e3 }); await app.waitForTimeout(300); };

    // ---- the prototype: its seeded demo workspace, Payments board, card PAY-142 ----
    const ctx = await browser.newContext({ viewport: VIEW, colorScheme: mode, reducedMotion: "reduce" });
    const proto = await ctx.newPage();
    await offline(proto);
    // every screen starts from the freshly seeded demo (theme System, so the emulated colour scheme decides)
    const protoGo = async (hash: string) => {
      await proto.goto(`${PROTO}#${hash}`);
      await proto.evaluate(() => { try { localStorage.clear(); } catch { /* file:// storage may be off */ } });
      await proto.reload();
      await proto.waitForTimeout(400);
    };
    const bmenu = click('button[aria-label="Board menu"]');

    const shots: Shot[] = [
      { name: "board", proto: () => protoGo("board-pay"), app: () => appBoard() },
      { name: "board-labels-open", proto: async (p) => { await protoGo("board-pay"); await click(".card .lbars")(p); },
        app: async (p) => { await appBoard(); await p.locator("button.lbars").first().click(); await p.waitForTimeout(250); } },
      { name: "board-menu", proto: async (p) => { await protoGo("board-pay"); await bmenu(p); },
        app: async (p) => { await appBoard(); await p.getByRole("button", { name: "Board menu" }).click(); } },
      { name: "board-background-picker", proto: async (p) => { await protoGo("board-pay"); await bmenu(p); await click('[data-a="sub"][data-v="bg"]')(p); },
        app: async (p) => { await appBoard(); await p.getByRole("button", { name: "Board menu" }).click(); await p.getByRole("menuitem", { name: /Change background/ }).click(); } },
      { name: "list-menu", proto: async (p) => { await protoGo("board-pay"); await click('button[aria-label="List actions"]')(p); },
        app: async (p) => { await appBoard(); await p.getByRole("button", { name: /^List actions for / }).first().click(); } },
      { name: "filter", proto: async (p) => { await protoGo("board-pay"); await click('[data-a="pop"][data-v="filter"]')(p); },
        app: async (p) => { await appBoard(); await p.getByRole("button", { name: /Filter/ }).first().click(); } },
      { name: "quick-edit", proto: async (p) => { await protoGo("board-pay"); await p.locator(".card").first().hover(); await click('[data-a="qeOpen"]')(p); },
        app: async (p) => { await appBoard(); await p.locator(".card").first().hover(); await p.getByRole("button", { name: /^Edit card / }).first().click(); } },
      { name: "drag-card", proto: async (p) => { await protoGo("board-pay"); await drag(p, ".card"); }, app: async (p) => { await appBoard(); await drag(p, ".card"); } },
      { name: "board-background-ocean", proto: async (p) => { await protoGo("board-pay"); await bmenu(p); await click('[data-a="sub"][data-v="bg"]')(p); await click('[data-a="setBg"][data-v="ocean"]')(p); await p.keyboard.press("Escape"); },
        app: async (p) => { await owner.api.patch(`/api/boards/${b.id}`, { background: { kind: "preset", value: "ocean" } }); await appBoard(); } },
      { name: "board-background-peach", proto: async (p) => { await protoGo("board-pay"); await bmenu(p); await click('[data-a="sub"][data-v="bg"]')(p); await click('[data-a="setBg"][data-v="peach"]')(p); await p.keyboard.press("Escape"); },
        app: async (p) => { await owner.api.patch(`/api/boards/${b.id}`, { background: { kind: "preset", value: "peach" } }); await appBoard(); await owner.api.patch(`/api/boards/${b.id}`, { background: null }); } },
      // the board menu's "Name, colour and visibility" item (data-v="pay"): the first [data-a=boardModal] is New board
      { name: "edit-board", proto: async (p) => { await protoGo("board-pay"); await bmenu(p); await click('.pop [data-a="boardModal"][data-v="pay"]')(p); },
        app: async (p) => { await appBoard(); await p.getByRole("button", { name: "Board menu" }).click(); await p.getByRole("menuitem", { name: /Name, colour and visibility/ }).click(); } },
      { name: "labels-dialog", proto: async (p) => { await protoGo("board-pay"); await bmenu(p); await click('.pop [data-a="labelsModal"]')(p); },
        app: async (p) => { await appBoard(); await p.getByRole("button", { name: "Board menu" }).click(); await p.getByRole("menuitem", { name: "Labels" }).click(); } },
      { name: "card", proto: () => protoGo("card-PAY-142"), app: async (p) => { await p.goto(`/app/card/${k.ref}`); await p.locator("dialog[open] .ttlrow").waitFor({ timeout: 15e3 }); await p.waitForTimeout(400); } },
      { name: "card-labels-picker", proto: async (p) => { await protoGo("card-PAY-142"); await click('[data-a="pop"][data-v="cm-labels"]')(p); },
        app: async (p) => { await p.goto(`/app/card/${k.ref}`); await p.locator("dialog[open] .ttlrow").waitFor({ timeout: 15e3 }); await p.locator("[data-field=labels] button.lbladd").click(); } },
      { name: "card-add-menu", proto: async (p) => { await protoGo("card-PAY-142"); await click('[data-a="pop"][data-v="cm-add"]')(p); },
        app: async (p) => { await p.goto(`/app/card/${k.ref}`); await p.locator("dialog[open] .ttlrow").waitFor({ timeout: 15e3 }); await p.locator("dialog[open] .acts").getByRole("button", { name: "Add", exact: true }).click(); } },
      { name: "card-menu", proto: async (p) => { await protoGo("card-PAY-142"); await click('[data-a="pop"][data-v="cm-more"]')(p); },
        app: async (p) => { await p.goto(`/app/card/${k.ref}`); await p.locator("dialog[open] .ttlrow").waitFor({ timeout: 15e3 }); await p.getByRole("button", { name: "Card actions" }).click(); } },
      { name: "empty-board", proto: async (p) => { await protoGo("board-pay"); await p.locator(".card .lbars").first().dispatchEvent("click"); await p.locator(".card .lbars").first().dispatchEvent("click"); // the toggle saves the seeded demo
          await p.evaluate((k) => { const st = JSON.parse(localStorage.getItem(k) ?? "null"); if (!st) throw new Error("no saved demo"); for (const w of Object.values(st.data) as { cards: { board: string }[] }[]) w.cards = w.cards.filter((c) => c.board !== "pay"); localStorage.setItem(k, JSON.stringify(st)); }, PKEY);
          await p.reload(); await p.waitForTimeout(400); },
        app: async () => { await appBoard((await emptyBoard()).prefix); } },
    ];

    for (const s of shots) {
      await soft(`${s.name} prototype`, async () => { await s.proto(proto); await proto.screenshot({ path: `${OUT}/${s.name}-proto-${mode}.png` }); await proto.mouse.up(); });
      await soft(`${s.name} app`, async () => { await s.app(app); await app.screenshot({ path: `${OUT}/${s.name}-app-${mode}.png` }); await app.mouse.up(); await app.keyboard.press("Escape"); });
    }
    await ctx.close();
  });
}
