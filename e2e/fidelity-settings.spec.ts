// SPDX-License-Identifier: FSL-1.1-MIT
// UI fidelity evidence for Settings (every tab), Account, the search palette, the bell, Undo toasts and the board
// dialogs Share, Move to another workspace and Import from Trello (docs/fidelity/settings.md). Each screen is captured
// twice, from prototype/index.html (opened as a file) and from the app, at 1280×800 in light and dark, into
// test-results/fidelity/settings/<screen>-{proto,app}-{light,dark}.png. It only captures: nothing here compares pixels,
// and a screen that can't be reached is logged as "fidelity skip:" so the rest still get captured.
import fs from "node:fs";
import path from "node:path";
import { test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { BASE, board, card, invite, mcp, team, tokenAgent } from "./helpers.ts";
import { fidelitySkips } from "./fidelity.ts";
import type { Person } from "./helpers.ts";

const OUT = path.resolve("test-results/fidelity/settings");
const PROTO = `file://${path.resolve("prototype/index.html")}`;
const FIXTURE = path.resolve("test/fixtures/trello-northwind.json");
const VIEW = { width: 1280, height: 800 };
const MODES = ["light", "dark"] as const;
type Mode = (typeof MODES)[number];

async function shot(page: Page, screen: string, who: "proto" | "app", mode: Mode) {
  await page.waitForTimeout(450); // let entry animations finish
  await page.screenshot({ path: path.join(OUT, `${screen}-${who}-${mode}.png`), animations: "disabled" });
}
const capture = fidelitySkips("settings");
// no request leaves the machine except to the app (the prototype's web fonts are blocked)
const offline = async (p: Page) => { await p.route(/^https?:\/\//, (r) => (r.request().url().startsWith(BASE) ? r.continue() : r.abort())); };
// scroll every scrolling box inside the open dialog to the end (Account's Danger zone, the Workspace tab's last box)
const scrollEnd = (p: Page) => p.evaluate(() => {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("dialog[open] *, .modal *, .mbox *"))) {
    const s = getComputedStyle(el);
    if (el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(s.overflowY)) el.scrollTop = el.scrollHeight;
  }
});
const intoView = (p: Page, sel: string) => p.locator(sel).first().evaluate((el) => el.scrollIntoView({ block: "start" }));

// ---------------- the prototype ----------------
// Its script is one block, so its state isn't reachable from outside; its own click handler runs any action named by
// data-a/data-v, so a throwaway button with those attributes opens each screen exactly as the dev panel does.
async function pa(p: Page, a: string, v = "") {
  await p.evaluate(([a, v]) => {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.a = a!; if (v) b.dataset.v = v; b.style.position = "fixed"; b.style.left = "-99px";
    document.body.appendChild(b); b.click(); b.remove();
  }, [a, v]);
  await p.waitForTimeout(350);
}

test.describe.configure({ mode: "serial", retries: 0 });
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });

test("prototype: settings, account, palette, bell, toasts, board dialogs", async ({ browser }) => {
  test.setTimeout(300e3);
  for (const mode of MODES) {
    const ctx = await browser.newContext({ viewport: VIEW, colorScheme: mode, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await offline(p);
    // every screen starts from the freshly seeded demo (theme System, so the emulated colour scheme decides), with
    // billing off as in the app (BILLING_ENABLED=false): the prototype's "Self-hosted" switch hides plans and limits
    const fresh = async (hash = "home") => {
      await p.goto(`${PROTO}#${hash}`);
      await p.evaluate(() => { try { localStorage.clear(); } catch { /* file:// storage may be off */ } });
      await p.reload();
      await p.waitForTimeout(400);
      await pa(p, "devHost", "self");
      await p.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.remove()));
    };
    const s = (name: string, run: () => Promise<void>) => capture(`${name} prototype ${mode}`, async () => { await run(); await shot(p, name, "proto", mode); });

    await s("account", async () => { await fresh(); await pa(p, "settings", "account"); });
    await s("account-minimal-email", async () => { await fresh(); await pa(p, "dev7", "minMe"); });
    await s("account-notifications", async () => { await fresh(); await pa(p, "dev6", "notifRows"); });
    await s("account-end", async () => { await fresh(); await pa(p, "settings", "account"); await scrollEnd(p); });
    await s("workspace", async () => { await fresh(); await pa(p, "settings", "workspace"); });
    await s("workspace-imports", async () => { await fresh(); await pa(p, "dev6", "impRecent"); });
    await s("data-privacy", async () => { await fresh(); await pa(p, "dev7", "data"); });
    await s("workspace-end", async () => { await fresh(); await pa(p, "settings", "workspace"); await scrollEnd(p); });
    await s("members", async () => { await fresh(); await pa(p, "settings", "members"); });
    await s("members-as-member", async () => { await fresh(); await pa(p, "dev6", "myInv"); });
    await s("webhooks", async () => { await fresh(); await pa(p, "dev6", "hooks"); });
    await s("webhook-off", async () => { await fresh(); await pa(p, "dev6", "hookOff"); });
    await s("webhook-secret", async () => { await fresh(); await pa(p, "dev6", "hookNew"); });
    await s("webhook-deleted", async () => { await fresh(); await pa(p, "dev6", "hookOff"); await pa(p, "hookDel"); const ok = p.locator(".modal .btn.danger, .mbox .btn.danger, dialog .btn.danger").filter({ hasText: /Delete endpoint/ }); if (await ok.count()) await ok.first().click(); });
    await s("audit", async () => { await fresh(); await pa(p, "dev6", "audit"); });
    await s("bell", async () => { await fresh(); await pa(p, "pop", "notif"); });
    await s("bell-unread", async () => { await fresh(); await pa(p, "pop", "notif"); await pa(p, "nfTab", "unread"); });
    await s("bell-import", async () => { await fresh(); await pa(p, "dev6", "impBell"); });
    await s("bell-empty", async () => { await fresh(); await pa(p, "dev6", "bellEmpty"); });
    await s("palette-recent", async () => { await fresh(); await pa(p, "dev7", "recent"); await p.waitForTimeout(300); });
    await s("palette-keyboard", async () => { await fresh(); await pa(p, "dev7", "recent"); await p.waitForTimeout(300); await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown"); });
    await s("palette-results", async () => { await fresh(); await pa(p, "cmdk"); await p.keyboard.type("retr"); });
    await s("palette-none", async () => { await fresh(); await pa(p, "cmdk"); await p.keyboard.type("zzqx"); });
    // an Undo toast from the same action as the app's: revoke a pending invite (the demo's invited guest)
    await s("undo-toast", async () => { await fresh(); await pa(p, "dev6", "myInv"); await p.waitForTimeout(200); await pa(p, "settings", "members"); await pa(p, "delUser", "g9"); await p.locator(".toast").first().waitFor({ timeout: 5e3 }); });
    await s("share", async () => { await fresh("board-pay"); await pa(p, "share"); });
    await s("move", async () => { await fresh(); await pa(p, "dev7", "move"); await p.waitForTimeout(300); });
    await s("import-source", async () => { await fresh(); await pa(p, "importStart"); });
    await s("import-boards", async () => { await fresh(); await pa(p, "importStart"); await pa(p, "impJsonDemo"); });
    await s("import-people", async () => { await fresh(); await pa(p, "importStart"); await pa(p, "impJsonDemo"); await pa(p, "impNext", "members"); });
    await s("import-preview", async () => { await fresh(); await pa(p, "importStart"); await pa(p, "impJsonDemo"); await pa(p, "impNext", "preview"); });
    await s("import-done", async () => { await fresh(); await pa(p, "importStart"); await pa(p, "impJsonDemo"); await pa(p, "impRun"); await p.locator(".imcenter .aico.ok").first().waitFor({ timeout: 15e3 }); });
    await s("import-error", async () => { await fresh(); await pa(p, "devImp", "error"); });
    await ctx.close();
  }
});

// ---------------- the app, seeded with the prototype's sample data ----------------
// Northwind Labs with Ana (owner, "you"), Priya (admin), Marek (member) and Lena (guest on Payments v2); a pending
// invite; two webhooks, one turned off; an agent asking Ana, an answer, a reply, a mention, a comment, an assignment
// and a finished Trello import in the bell; Recent items of each kind; and a second workspace so Move shows.
type Seed = { owner: Person; ws: string; marek: Person | null; pay: string; hookOff: string | null };
async function seed(browser: Browser): Promise<Seed> {
  const warn = (what: string, r: { status: number; json: unknown }) => { if (r.status >= 300) console.warn(`fidelity-settings seed: ${what} → ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`); return r; };
  const soft = async <T,>(what: string, f: () => Promise<T>): Promise<T | null> => { try { return await f(); } catch (e) { console.warn(`fidelity-settings seed: ${what}: ${String(e).slice(0, 200)}`); return null; } };
  const { owner, ws } = await team(browser, "Northwind Labs");
  const pay = await board(owner, ws, "Payments v2", { prefix: "PAY" });
  await soft("board Onboarding", () => board(owner, ws, "Onboarding revamp", { prefix: "ONB" }));
  await soft("board Mobile", () => board(owner, ws, "Mobile app 3.0", { prefix: "MOB" }));
  const l0 = pay.lists[0]!.id, l1 = pay.lists[Math.min(1, pay.lists.length - 1)]!.id;
  const k1 = await card(owner, l1, "Migrate webhook retries to queue-based worker");
  const k2 = await card(owner, l0, "3-D Secure challenge modal");
  await soft("card", () => card(owner, l0, "Support partial refunds on split payments"));

  const priya = await soft("invite Priya", () => invite(browser, owner, ws, "admin", { name: "Priya Shah" }));
  const marek = await soft("invite Marek", () => invite(browser, owner, ws, "member", { name: "Marek Novak" }));
  await soft("invite Lena", () => invite(browser, owner, ws, "guest", { name: "Lena Fischer", boardId: pay.id }));
  // pending: one from Ana, and a guest Marek invited to Payments (his "Invites you sent")
  warn("pending invite", await owner.api.post(`/api/workspaces/${ws}/invitations`, { email: "jonas@northwind.example", role: "member" }));
  if (marek) warn("Marek's guest invite", await marek.api.post(`/api/workspaces/${ws}/invitations`, { email: "sam@contractor.example", role: "guest", boardId: pay.id }));

  // webhooks (prototype setHooks): one on, one turned off
  let hookOff: string | null = null;
  warn("webhook", await owner.api.post(`/api/workspaces/${ws}/webhooks`, { url: "https://hooks.northwind.example/kumiban", events: ["decision.created", "decision.answered", "card.moved"] }));
  const h2 = warn("webhook 2", await owner.api.post(`/api/workspaces/${ws}/webhooks`, { url: "https://ci.northwind.example/kb", events: ["card.moved"] }));
  const h2id = (h2.json as { webhook?: { id?: string } })?.webhook?.id;
  if (h2id) { warn("webhook off", await owner.api.patch(`/api/workspaces/${ws}/webhooks/${h2id}`, { active: false })); hookOff = h2id; }

  // the bell: ask (Ana's agent waits on her), answer (Priya answers Ana's agent), reply, mention, comment, assign
  let decisionId: string | null = null, agentId: string | null = null;
  await soft("agent", async () => {
    const a = await tokenAgent(owner, ws, "Claude Code · Ana");
    agentId = a.id;
    const m = mcp(owner.ctx.request, a.token);
    await m.init();
    if (priya) {
      const r = await m.call("ask_person", { card_id: k2.ref, question: "Offline cache: 24 hours or 7 days?", to: priya.id, options: [{ label: "24 hours" }, { label: "7 days" }], wait_seconds: 0 });
      const id = (r.out as { decision_id?: string } | null)?.decision_id;
      if (id) warn("Priya answers", await priya.api.post(`/api/decisions/${id}/answer`, { option: "A" }));
    }
    for (const q of ["Which retry strategy should the new webhook worker use?", "Partial refunds: refund fees proportionally, or keep them?"]) {
      const r = await m.call("ask_person", { card_id: k1.ref, question: q, options: [{ label: "Capped exponential backoff, 24h", recommended: true }, { label: "Retry until success" }], wait_seconds: 0 });
      decisionId = (r.out as { decision_id?: string } | null)?.decision_id ?? decisionId;
    }
    const s = await m.call("send_message", { body: "Scheduled for 22:00. I will post results on the card.", user_id: owner.id });
    if (s.error) console.warn(`fidelity-settings seed: send_message: ${s.error.slice(0, 200)}`);
  });
  if (marek) {
    warn("mention", await marek.api.post(`/api/cards/${k1.id}/comments`, { body: "@Ana Ruiz your call on the customer-facing side." }));
    warn("comment", await marek.api.post(`/api/cards/${k1.id}/comments`, { body: "Retries look good on staging." }));
    const mk = await soft("Marek's card", () => card(marek, l0, "Receipt email redesign"));
    if (mk && priya) warn("assign", await priya.api.patch(`/api/cards/${mk.id}`, { ownerId: owner.id }));
  }
  // a finished Trello import (bell row and Workspace › Recent imports)
  await soft("import", async () => {
    const data = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as unknown;
    const d = warn("import json", await owner.api.post(`/api/workspaces/${ws}/imports/json`, { data })).json as { import?: { id: string; trelloBoards?: { trelloId?: string; id?: string }[] } };
    if (!d.import) return;
    const ids = (d.import.trelloBoards ?? []).map((b) => b.trelloId ?? b.id ?? "").filter(Boolean);
    warn("import start", await owner.api.post(`/api/imports/${d.import.id}/start`, { boardIds: ids }));
    for (let i = 0; i < 40; i++) {
      const rows = (await owner.api.get(`/api/workspaces/${ws}/imports`)).json.imports as { status: string }[] | undefined;
      if (rows?.some((x) => x.status !== "queued" && x.status !== "running" && x.status !== "draft")) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  });
  // Recent: a card, a decision, a chat and a board, the board newest
  for (const [kind, id] of [["card", k2.id], ["decision", decisionId], ["chat", agentId], ["card", k1.id], ["board", pay.id]] as const) {
    if (id) warn(`recent ${kind}`, await owner.api.post(`/api/workspaces/${ws}/recent`, { kind, id }));
  }
  // a second workspace, so Board menu › Move to another workspace has somewhere to go
  warn("second workspace", await owner.api.post("/api/workspaces", { name: "Acme Studio", title: "Product manager" }));
  return { owner, ws, marek, pay: pay.prefix, hookOff };
}

test("app: settings, account, palette, bell, toasts, board dialogs", async ({ browser }) => {
  test.setTimeout(420e3);
  const { owner, ws, marek, pay, hookOff } = await seed(browser);
  for (const mode of MODES) {
    await owner.api.patch("/api/me", { theme: mode });
    const p = await owner.ctx.newPage();
    await p.setViewportSize(VIEW);
    await p.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
    await offline(p);
    await p.goto("/app");
    await p.evaluate((id) => { try { localStorage.setItem("kb-ws", id); } catch { /* private mode */ } }, ws);
    const open = async (path = "/app") => { await p.goto(path); await p.waitForLoadState("networkidle"); };
    const settings = async (tab: string) => {
      await open(`/app?settings=${tab === "account" ? "account" : "workspace"}`);
      const dlg = p.locator("dialog[open].setdlg");
      await dlg.waitFor({ timeout: 15e3 });
      if (tab !== "account" && tab !== "workspace") await dlg.locator("nav").getByRole("button", { name: tab, exact: true }).click();
      await p.waitForTimeout(300);
    };
    const s = (name: string, run: () => Promise<void>) => capture(`${name} app ${mode}`, async () => { await run(); await shot(p, name, "app", mode); await p.keyboard.press("Escape"); });

    await s("account", () => settings("account"));
    await s("account-minimal-email", async () => { await settings("Notifications"); await p.locator("#minMe").evaluate((el) => el.scrollIntoView({ block: "center" })); });
    await s("account-notifications", async () => { await settings("Notifications"); await p.locator(".nptbl").evaluate((el) => el.scrollIntoView({ block: "center" })); });
    await s("account-end", async () => { await settings("account"); await scrollEnd(p); });
    await s("workspace", () => settings("workspace"));
    await s("workspace-imports", async () => { await settings("workspace"); await p.getByText("Recent imports").first().evaluate((el) => el.scrollIntoView({ block: "center" })); });
    await s("data-privacy", async () => { await settings("workspace"); await intoView(p, "#data"); });
    await s("workspace-end", async () => { await settings("workspace"); await scrollEnd(p); });
    await s("members", () => settings("Members and roles"));
    await s("webhooks", () => settings("Webhooks"));
    await s("webhook-off", async () => { if (!hookOff) throw new Error("no turned-off webhook was seeded"); await settings("Webhooks"); await p.locator(".hookrow").filter({ hasText: "ci.northwind.example" }).click(); });
    await s("webhook-secret", async () => {
      await settings("Webhooks");
      await p.getByRole("button", { name: "Add endpoint" }).click();
      await p.getByLabel("Endpoint URL").fill(`https://hooks-${mode}.northwind.example/kumiban`);
      await p.locator("form.hookadd").getByRole("button", { name: "Add endpoint" }).click();
      await p.locator(".tokbox").waitFor({ timeout: 10e3 });
    });
    await s("webhook-deleted", async () => {
      await settings("Webhooks");
      await p.locator(".hookrow").filter({ hasText: `hooks-${mode}.northwind.example` }).click();
      await p.getByRole("button", { name: /Delete endpoint/ }).first().click();
      await p.locator(".toast").first().waitFor({ timeout: 10e3 });
    });
    await s("audit", () => settings("Audit log"));
    await s("bell", async () => { await open(); await p.getByRole("button", { name: /Notifications/ }).first().click(); });
    await s("bell-unread", async () => { await open(); await p.getByRole("button", { name: /Notifications/ }).first().click(); await p.locator(".nfseg").getByRole("tab", { name: /Unread/ }).click(); });
    await s("bell-import", async () => { await open(); await p.getByRole("button", { name: /Notifications/ }).first().click(); await p.locator(".nf").filter({ hasText: /Trello|import/i }).first().evaluate((el) => el.scrollIntoView({ block: "center" })); });
    await s("palette-recent", async () => { await open(); await p.keyboard.press("Control+k"); await p.getByText("Recent", { exact: true }).waitFor({ timeout: 10e3 }); });
    await s("palette-keyboard", async () => { await open(); await p.keyboard.press("Control+k"); await p.getByText("Recent", { exact: true }).waitFor({ timeout: 10e3 }); await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown"); });
    await s("palette-results", async () => { await open(); await p.keyboard.press("Control+k"); await p.keyboard.type("retr"); await p.getByRole("option").first().waitFor({ timeout: 10e3 }); });
    await s("palette-none", async () => { await open(); await p.keyboard.press("Control+k"); await p.keyboard.type("zzqx"); await p.locator(".palnone").waitFor({ timeout: 10e3 }); });
    await s("share", async () => { await open(`/app/b/${pay}`); await p.getByRole("button", { name: "Share", exact: true }).click(); await p.locator("dialog[open] .shb").waitFor({ timeout: 10e3 }); });
    await s("move", async () => { await open(`/app/b/${pay}`); await p.getByRole("button", { name: "Board menu" }).click(); await p.getByRole("menuitem", { name: "Move to another workspace…" }).click(); await p.getByRole("dialog", { name: "Move to another workspace" }).waitFor({ timeout: 10e3 }); });
    // Import from Trello: the source screen, then the fixture export through boards, people, preview and done
    const imp = () => p.locator("dialog[open].imp");
    await s("import-source", async () => { await open("/app/import"); await imp().waitFor({ timeout: 10e3 }); });
    const toBoards = async () => {
      await open("/app/import");
      await imp().waitFor({ timeout: 10e3 });
      await imp().locator('input[type="file"]').setInputFiles(FIXTURE);
      await imp().locator(".imrow").first().waitFor({ timeout: 15e3 });
      // the seed imported this export already: tick "Import a copy" so Continue goes on (the boards shot shows the chip)
      const copy = imp().getByRole("checkbox", { name: /Import a copy/ });
      for (let i = 0; i < await copy.count(); i++) await copy.nth(i).check().catch(() => {});
    };
    const next = () => imp().getByRole("button", { name: "Continue" }).click();
    await s("import-boards", toBoards);
    await s("import-people", async () => { await toBoards(); await next(); });
    await s("import-preview", async () => { await toBoards(); await next(); await next(); });
    await s("import-done", async () => { await toBoards(); await next(); await next(); await imp().locator(".imfoot .btn.pri").click(); await imp().locator(".imcenter .aico.ok").waitFor({ timeout: 30e3 }); });
    await s("import-error", async () => {
      await open("/app/import");
      await imp().waitFor({ timeout: 10e3 });
      await imp().locator('input[type="file"]').setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"title":"not a Trello export"}') });
      await imp().locator(".aico.bad").waitFor({ timeout: 10e3 });
    });
    // an Undo toast: revoke the pending invite (the toast's Undo brings it back for the next mode)
    await capture(`undo-toast app ${mode}`, async () => {
      await settings("Members and roles");
      await p.getByRole("button", { name: /Revoke/ }).first().click();
      await p.locator(".toast").first().waitFor({ timeout: 10e3 });
      await p.waitForTimeout(150);
      await shot(p, "undo-toast", "app", mode);
      await p.locator(".toast").getByRole("button", { name: "Undo" }).first().click().catch(() => {});
      await p.waitForTimeout(500);
    });
    await p.close();

    // Marek (member): Members and roles with "Invites you sent"
    if (marek) {
      await marek.api.patch("/api/me", { theme: mode });
      const m = await marek.ctx.newPage();
      await m.setViewportSize(VIEW);
      await m.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
      await offline(m);
      await capture(`members-as-member app ${mode}`, async () => {
        await m.goto("/app");
        await m.evaluate((id) => { try { localStorage.setItem("kb-ws", id); } catch { /* private mode */ } }, ws);
        await m.goto("/app?settings=workspace");
        await m.locator("dialog[open].setdlg nav").getByRole("button", { name: "Members and roles" }).click();
        await shot(m, "members-as-member", "app", mode);
      });
      await m.close();
    } else console.log(`fidelity skip: members-as-member app ${mode}: Marek wasn't seeded`);
  }
});
