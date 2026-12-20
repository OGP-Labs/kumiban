// SPDX-License-Identifier: FSL-1.1-MIT
// UI fidelity evidence for the public and system pages (docs/fidelity/pages.md): the landing page as the server serves
// it, /privacy and /terms, Down for maintenance (all four copy variants), 404 (signed out and in the app), Something went
// wrong, the offline page, the page an agent opens to sign in (form, several workspaces, reconnect, connected, cancelled,
// expired, guest) and four emails through the real renderer. Each screen is captured twice, from prototype/index.html
// (opened as a file) and from the app, at 1280×800 (emails 600 wide, phone shots 390×844) in light and dark, into
// test-results/fidelity/pages/<screen>-{proto,app}-{light,dark}.png. It only captures: nothing here compares pixels, and a
// screen that can't be reached is logged as "fidelity skip:" and skipped.
import crypto from "node:crypto";
import path from "node:path";
import { test } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { BASE, context, invite, team } from "./helpers.ts";
import type { Person } from "./helpers.ts";
import { fidelitySkips } from "./fidelity.ts";
import { landingHtml } from "../src/server/web.ts";
import { cspHeader } from "../src/server/csp.ts";
import { boardProposedEmail, decisionWaitingEmail } from "../src/server/email/notifications.ts";
import { welcomeEmail } from "../src/server/email/account.ts";

const OUT = path.resolve("test-results/fidelity/pages");
const PROTO = `file://${path.resolve("prototype/index.html")}`;
const VIEW = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const MAIL_VIEW = { width: 600, height: 800 };
const LOGO = path.resolve("design/emails/assets/logo-48.png");
const MODES = ["light", "dark"] as const;
type Mode = (typeof MODES)[number];
type Who = "proto" | "app";

async function shot(page: Page, screen: string, who: Who, mode: Mode, fullPage = false) {
  await page.waitForTimeout(400); // let entry animations finish
  await page.screenshot({ path: path.join(OUT, `${screen}-${who}-${mode}.png`), animations: "disabled", fullPage });
}
const capture = fidelitySkips("pages");

// Down for maintenance: MAINTENANCE_UNTIL and STATUS_URL, each set or not (app: the API's 503). The prototype's dev panel
// has three of the four (dev panel › designs › Maintenance …); "time, no status page" exists only in the app.
const MAINT = [
  { screen: "maintenance", until: "14:00 UTC", status: true, dev: "mUntil" },
  { screen: "maintenance-until", until: "14:00 UTC", status: false, dev: "" },
  { screen: "maintenance-status", until: "", status: true, dev: "mStatus" },
  { screen: "maintenance-none", until: "", status: false, dev: "mNone" },
] as const;

// the prototype's email gallery samples (EMAILS in prototype/index.html), rendered by the app with the same values
const APP = "https://kb.example.test";
const COMMON = { appUrl: APP, to: "lena@example.test", workspace: "Northwind Labs", unsubscribeUrl: `${APP}/unsubscribe/tok` };
const WAITING = { decisionUrl: `${APP}/decision/x`, title: "Refund to card or <store> credit?", asker: "Claude Code · Lena", board: "Payments", card: { ref: "PAY-12", title: "Refund flow", url: `${APP}/card/k` }, options: [{ key: "A", label: "Refund to card", recommended: true }, { key: "B", label: "Store credit" }], byAgent: true };
const EMAILS: [string, () => string][] = [
  ["decision-waiting", () => decisionWaitingEmail(COMMON, WAITING).html],
  ["decision-waiting-minimal", () => decisionWaitingEmail({ ...COMMON, minimal: true }, WAITING).html],
  ["board-proposed", () => boardProposedEmail(COMMON, { agent: "Claude Code · Lena", initials: "CC", name: "Northwind API", prefix: "API", lists: ["Backlog", "In progress", "Done"], repo: "northwind/api", reason: "No board is linked to northwind/api yet.", chatUrl: `${APP}/app/chat/a1`, time: "just now", expires: "Dec 17" }).html],
  ["welcome", () => welcomeEmail(APP, "lena@example.test", "Lena Ito").html],
];

async function mailPage(ctx: BrowserContext, mode: Mode, html: string, screen: string, who: Who) {
  const p = await ctx.newPage();
  await p.setViewportSize(MAIL_VIEW);
  await p.emulateMedia({ colorScheme: mode });
  // the logo the layout links to is served from the repository's file; nothing leaves the machine
  await p.route("https://kb.example.test/**", (r) => (r.request().url().endsWith("/email/logo-48.png") ? r.fulfill({ path: LOGO, contentType: "image/png" }) : r.abort()));
  await p.setContent(html, { waitUntil: "load" });
  await shot(p, `email-${screen}`, who, mode, true);
  await p.close();
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300e3);
// a wait that can't succeed skips that screen after 10 s instead of holding the whole test to its time limit
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });

// Since the boot block (src/server/web.ts bootBlock) the app page carries its config and session, so it no longer
// calls GET /api/config on load and a routed API error is never seen: the page is served without the block, as when
// the server can't build one, so the app fetches /api/config and meets the routed 503 or 500.
async function withoutBoot(p: Page, url: string) {
  await p.route(`${BASE}${url}`, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/<script type="application\/json" id="boot">[\s\S]*?<\/script>/, "") });
  });
}

test("prototype: landing, legal, system pages, agent sign-in, emails", async ({ browser }) => {
  for (const mode of MODES) {
    const ctx = await browser.newContext({ viewport: VIEW, colorScheme: mode });
    const page = await ctx.newPage();
    const go = async (hash: string) => { await page.goto(`${PROTO}#${hash}`); await page.waitForLoadState("load"); await page.waitForTimeout(300); };
    // the prototype keeps its state inside one block scope, so screens are opened through its own dev panel (the wrench)
    const dev = async (a: string, v: string) => {
      await go("home");
      await page.locator("[data-a=devToggle]").first().click();
      await page.locator(`.devmenu [data-a="${a}"][data-v="${v}"]`).first().click({ timeout: 10e3 });
      await page.waitForTimeout(400);
    };

    // the landing page as kumiban.com serves it (billing off), opened on its own so the whole page can be captured
    await capture(`proto landing ${mode}`, async () => {
      await go("home");
      const html = await page.evaluate(() => { const w = window as unknown as { landBillingOff: (h: string) => string; LANDING_SRC: string }; return w.landBillingOff(w.LANDING_SRC); });
      for (const [screen, vp] of [["landing", VIEW], ["landing-phone", PHONE]] as const) {
        const lp = await ctx.newPage();
        await lp.setViewportSize(vp);
        await lp.setContent(html, { waitUntil: "load" });
        await shot(lp, screen, "proto", mode, true);
        await lp.close();
      }
    });

    for (const m of MAINT) {
      if (!m.dev) continue;
      // the menu item sets ui.maint, but its synchronous render puts #home back before the hash change lands, so the
      // page is opened by its address afterwards (ui.maint stays set in memory)
      await capture(`proto ${m.screen} ${mode}`, async () => { await dev("dev7", m.dev); await go("maintenance"); await page.getByRole("heading", { name: "Down for maintenance" }).waitFor({ timeout: 5e3 }); await shot(page, m.screen, "proto", mode); });
    }
    await capture(`proto 404 ${mode}`, async () => { await go("404"); await shot(page, "404", "proto", mode); });
    await capture(`proto 404 in app ${mode}`, async () => { await go("no-such-page"); await shot(page, "404-app", "proto", mode); });
    await capture(`proto error ${mode}`, async () => { await go("error"); await shot(page, "error", "proto", mode); });
    await capture(`proto offline ${mode}`, async () => { await go("offline"); await shot(page, "offline", "proto", mode); });
    await capture(`proto offline phone ${mode}`, async () => { await page.setViewportSize(PHONE); await go("offline"); await shot(page, "offline-phone", "proto", mode); await page.setViewportSize(VIEW); });
    await capture(`proto maintenance phone ${mode}`, async () => { await page.setViewportSize(PHONE); await dev("dev7", "mUntil"); await go("maintenance"); await shot(page, "maintenance-phone", "proto", mode); await page.setViewportSize(VIEW); });

    // agent sign-in (#authorize?client=Claude Code&demo=…; the dev panel's "Agent sign-in (v1)" items)
    const az = async (demo: string) => dev("devAz", demo);
    await capture(`proto consent ${mode}`, async () => { await az("one"); await shot(page, "consent", "proto", mode); });
    await capture(`proto consent many ${mode}`, async () => { await az("many"); await shot(page, "consent-many", "proto", mode); });
    await capture(`proto consent reconnect ${mode}`, async () => { await az("reconnect"); await shot(page, "consent-reconnect", "proto", mode); });
    await capture(`proto consent guest ${mode}`, async () => { await az("guest"); await shot(page, "consent-guest", "proto", mode); });
    await capture(`proto consent connected ${mode}`, async () => { await az("one"); await page.getByRole("button", { name: "Allow", exact: true }).click(); await shot(page, "consent-connected", "proto", mode); });
    await capture(`proto consent cancelled ${mode}`, async () => { await az("one"); await page.getByRole("button", { name: "Cancel", exact: true }).click(); await shot(page, "consent-cancelled", "proto", mode); });
    await capture(`proto consent expired ${mode}`, async () => { await dev("devGo", "authzx"); await shot(page, "consent-expired", "proto", mode); });
    await capture(`proto consent phone ${mode}`, async () => { await page.setViewportSize(PHONE); await az("many"); await shot(page, "consent-phone", "proto", mode); await page.setViewportSize(VIEW); });

    // emails: the gallery, then each sample on its own at 600 px (the dark file in dark mode)
    await capture(`proto email gallery ${mode}`, async () => { await dev("devGo2", "emails"); await page.locator('[data-a=emPick][data-v="decision-waiting"]').click(); await page.waitForTimeout(400); await shot(page, "email-gallery", "proto", mode); });
    for (const [key] of EMAILS) {
      await capture(`proto email ${key} ${mode}`, async () => {
        // the gallery shows each email's light and dark file side by side as iframe srcdoc
        await dev("devGo2", "emails");
        await page.locator(`[data-a=emPick][data-v="${key}"]`).click();
        await page.waitForTimeout(300);
        const html = await page.locator(".galframes iframe").nth(mode === "light" ? 0 : 1).getAttribute("srcdoc");
        if (!html) throw new Error(`no prototype email ${key}`);
        await mailPage(ctx, mode, html, key, "proto");
      });
    }

    // legal pages, signed in ("Open Kumiban" in the header; the app side is captured signed in too)
    for (const kind of ["privacy", "terms"] as const) {
      await capture(`proto ${kind} ${mode}`, async () => {
        await dev("dev7", kind);
        await shot(page, kind, "proto", mode);
        await page.evaluate(() => document.getElementById("lg-4")?.scrollIntoView({ block: "start" }));
        await shot(page, `${kind}-table`, "proto", mode);
        await page.evaluate(() => document.getElementById("lg-5")?.scrollIntoView({ block: "start" }));
        await shot(page, `${kind}-retention`, "proto", mode);
        await page.setViewportSize(PHONE);
        await page.evaluate(() => window.scrollTo(0, 0));
        await shot(page, `${kind}-phone`, "proto", mode);
        await page.setViewportSize(VIEW);
      });
    }
    await ctx.close();
  }
});

// one fresh sign-in request from a registered client, opened in the page (/authorize → /authorize?req=…)
async function openConsent(page: Page, clientId: string) {
  const challenge = crypto.createHash("sha256").update(crypto.randomBytes(32).toString("base64url")).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "http://localhost:4567/callback", code_challenge: challenge, code_challenge_method: "S256", state: "fidelity", resource: `${BASE}/mcp` });
  await page.goto(`/authorize?${q}`);
  await page.waitForURL(/\/authorize\?req=/);
  await page.waitForLoadState("networkidle");
}
async function personPage(p: Person, mode: Mode, vp = VIEW) {
  const page = await p.ctx.newPage();
  await page.setViewportSize(vp);
  await page.emulateMedia({ colorScheme: mode });
  // the agent's callback answers 204, so the page stays on the result card instead of leaving for the agent
  await page.route("http://localhost:4567/**", (r) => r.fulfill({ status: 204, body: "" }));
  return page;
}

test("app: landing, legal, system pages, agent sign-in, emails", async ({ browser }) => {
  const { owner, ws } = await team(browser, "Northwind Labs");
  const boards: string[] = [];
  for (const [name, color] of [["Payments v2", "#3343B8"], ["Onboarding revamp", "#0F766E"], ["Mobile app 3.0", "#7C3AED"]] as const) {
    const r = await owner.api.post(`/api/workspaces/${ws}/boards`, { name, color, visibility: "workspace", template: "blank" });
    if (r.status < 300) boards.push(r.json.board.id as string); else console.log(`fidelity-pages seed: board ${name} → ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  }
  let guest: Person | null = null;
  try { guest = await invite(browser, owner, ws, "guest", { name: "Gil Guest", ...(boards[0] ? { boardId: boards[0] } : {}) }); } catch (e) { console.log(`fidelity-pages seed: guest: ${String(e).slice(0, 200)}`); }
  const reg = await owner.api.post("/register", { client_name: "Claude Code", redirect_uris: ["http://localhost:4567/callback"] });
  const clientId = (reg.json as { client_id?: string }).client_id ?? "";
  if (!clientId) console.log(`fidelity-pages seed: register → ${reg.status} ${JSON.stringify(reg.json).slice(0, 200)}`);
  // service workers blocked: the app's worker would fetch pages and API calls that the maintenance and error captures route
  const anon = await context(browser, undefined, { serviceWorkers: "block" });
  // the landing page's fonts stylesheet, as the real server links it
  const served = await (await anon.request.get(`${BASE}/`)).text();
  const fontsFile = /<link rel="stylesheet" href="\/(assets\/[^"]+\.css)">/.exec(served)?.[1] ?? null;
  const fonts = fontsFile ? { file: fontsFile, css: await (await anon.request.get(`${BASE}/${fontsFile}`)).text() } : null;
  const env = (o: { contactEmail?: string; sourceUrl?: string; billing?: boolean }) => ({ appUrl: BASE, sourceUrl: o.sourceUrl ?? "https://github.com/OGP-Labs/kumiban", sourceUrlSet: !!o.sourceUrl, contactEmail: o.contactEmail ?? "", billingEnabled: !!o.billing }) as unknown as Parameters<typeof landingHtml>[0];
  // landing variants: the e2e server as it runs (billing off, no CONTACT_EMAIL, no SOURCE_URL), then the same rewrite
  // (src/server/web.ts landingHtml) with CONTACT_EMAIL and SOURCE_URL set, served at / with its real CSP
  const LANDINGS: [string, Parameters<typeof landingHtml>[0] | null][] = [
    ["landing", null],
    ["landing-contact", env({ contactEmail: "hello@example.test", sourceUrl: "https://github.com/example/kumiban" })],
  ];

  for (const mode of MODES) {
    const out = await anon.newPage();
    await out.setViewportSize(VIEW);
    await out.emulateMedia({ colorScheme: mode });

    for (const [screen, e] of LANDINGS) {
      for (const [suffix, vp] of [["", VIEW], ["-phone", PHONE]] as const) {
        await capture(`app ${screen}${suffix} ${mode}`, async () => {
          const lp = await anon.newPage();
          await lp.setViewportSize(vp);
          await lp.emulateMedia({ colorScheme: mode });
          if (e) {
            const html = landingHtml(e, fonts);
            await lp.route(`${BASE}/`, (r) => r.fulfill({ status: 200, body: html, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": cspHeader(html, []) } }));
          }
          const errors: string[] = [];
          lp.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
          await lp.goto("/");
          await lp.waitForLoadState("networkidle");
          if (errors.length) console.log(`fidelity-pages: ${screen}${suffix} console errors: ${errors.join(" | ").slice(0, 400)}`);
          await shot(lp, `${screen}${suffix}`, "app", mode, true);
          await lp.close();
        });
      }
    }

    for (const m of MAINT) {
      await capture(`app ${m.screen} ${mode}`, async () => {
        const p = await anon.newPage();
        await p.setViewportSize(VIEW);
        await p.emulateMedia({ colorScheme: mode });
        await withoutBoot(p, "/signin");
        await p.route("**/api/**", (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "maintenance", message: "Kumiban is down for maintenance.", until: m.until, statusUrl: m.status ? "https://status.example.test" : "" } }) }));
        await p.goto("/signin");
        await p.getByRole("heading", { name: "Down for maintenance" }).waitFor();
        await shot(p, m.screen, "app", mode);
        if (m.screen === "maintenance") { await p.setViewportSize(PHONE); await shot(p, "maintenance-phone", "app", mode); }
        await p.close();
      });
    }
    await capture(`app 404 ${mode}`, async () => { await out.goto("/no-such-page"); await out.waitForLoadState("networkidle"); await shot(out, "404", "app", mode); });
    await capture(`app error ${mode}`, async () => {
      const p = await anon.newPage();
      await p.setViewportSize(VIEW);
      await p.emulateMedia({ colorScheme: mode });
      await withoutBoot(p, "/signin");
      await p.route("**/api/config", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "Something went wrong.", requestId: "7F3A-21C9" } }) }));
      await p.goto("/signin");
      await p.getByRole("heading", { name: "Something went wrong" }).waitFor();
      await shot(p, "error", "app", mode);
      await p.close();
    });
    await capture(`app offline ${mode}`, async () => {
      await out.goto("/offline"); await out.waitForLoadState("networkidle"); await shot(out, "offline", "app", mode);
      await out.setViewportSize(PHONE); await shot(out, "offline-phone", "app", mode); await out.setViewportSize(VIEW);
    });

    await out.close();

    // signed in: the 404 inside the app, and the agent sign-in page
    const page = await personPage(owner, mode);
    // legal pages signed in ("Open Kumiban" in the header), as the prototype shows them
    for (const kind of ["privacy", "terms"] as const) {
      await capture(`app ${kind} ${mode}`, async () => {
        await page.goto(`/${kind}`);
        await page.waitForLoadState("networkidle");
        await shot(page, kind, "app", mode);
        await page.evaluate(() => document.getElementById("lg-4")?.scrollIntoView({ block: "start" }));
        await shot(page, `${kind}-table`, "app", mode);
        await page.evaluate(() => document.getElementById("lg-5")?.scrollIntoView({ block: "start" }));
        await shot(page, `${kind}-retention`, "app", mode);
        await page.setViewportSize(PHONE);
        await page.evaluate(() => window.scrollTo(0, 0));
        await shot(page, `${kind}-phone`, "app", mode);
        await page.setViewportSize(VIEW);
      });
    }
    await capture(`app 404 in app ${mode}`, async () => { await page.goto("/app/no-such-page"); await page.waitForLoadState("networkidle"); await shot(page, "404-app", "app", mode); });
    await capture(`app consent expired ${mode}`, async () => { await page.goto("/authorize?req=fidelity-expired"); await page.getByRole("heading", { name: "This link has expired" }).waitFor(); await shot(page, "consent-expired", "app", mode); });
    if (clientId) {
      if (mode === "light") {
        // first pass: connect once (the "connected" card), so every later sign-in from this client is a reconnect
        await capture(`app consent ${mode}`, async () => { await openConsent(page, clientId); await page.getByRole("heading", { name: /^Connect / }).waitFor(); await shot(page, "consent", "app", mode); });
        await capture(`app consent cancelled ${mode}`, async () => { await page.getByRole("button", { name: "Cancel", exact: true }).click(); await page.getByRole("heading", { name: "Not connected" }).waitFor(); await shot(page, "consent-cancelled", "app", mode); });
        await capture(`app consent connected ${mode}`, async () => { await openConsent(page, clientId); await page.getByRole("button", { name: "Allow", exact: true }).click(); await page.getByRole("heading", { name: / is connected$/ }).waitFor(); await shot(page, "consent-connected", "app", mode); });
      }
      await capture(`app consent reconnect ${mode}`, async () => { await openConsent(page, clientId); await page.getByRole("heading", { name: /^Reconnect / }).waitFor(); await shot(page, "consent-reconnect", "app", mode); });
    }
    await page.close();
    if (!guest) console.log(`fidelity skip: app consent guest ${mode}: no guest could be invited`);
    if (guest && clientId) {
      const gp = await personPage(guest, mode);
      await capture(`app consent guest ${mode}`, async () => { await openConsent(gp, clientId); await gp.getByRole("heading", { name: "Guests can’t connect agents" }).waitFor(); await shot(gp, "consent-guest", "app", mode); });
      await gp.close();
    }
    // emails through the real renderer (src/server/email), 600 px wide
    for (const [key, html] of EMAILS) await capture(`app email ${key} ${mode}`, async () => mailPage(anon, mode, html(), key, "app"));
  }

  // several workspaces (a second one, with no agent yet) and the dark-mode first-time form, from a second person who
  // hasn't connected this client: Marek joins as a member, then gets a workspace of his own
  if (clientId) {
    let marek: Person | null = null;
    try { marek = await invite(browser, owner, ws, "member", { name: "Marek Novak" }); await marek.api.post("/api/workspaces", { name: "Side projects", title: "Developer" }); } catch (e) { console.log(`fidelity-pages seed: second person: ${String(e).slice(0, 200)}`); }
    for (const mode of MODES) {
      if (!marek) break;
      const p = await personPage(marek, mode);
      if (mode === "dark") {
        await capture(`app consent ${mode}`, async () => { await openConsent(p, clientId); await p.getByRole("heading", { name: /^Connect / }).waitFor(); await shot(p, "consent", "app", mode); });
        await capture(`app consent cancelled ${mode}`, async () => { await p.getByRole("button", { name: "Cancel", exact: true }).click(); await p.getByRole("heading", { name: "Not connected" }).waitFor(); await shot(p, "consent-cancelled", "app", mode); });
        await capture(`app consent connected ${mode}`, async () => { await openConsent(p, clientId); await p.getByText("Northwind Labs", { exact: true }).first().click(); await p.getByRole("button", { name: "Allow", exact: true }).click(); await p.getByRole("heading", { name: / is connected$/ }).waitFor(); await shot(p, "consent-connected", "app", mode); });
      }
      await capture(`app consent many ${mode}`, async () => { await openConsent(p, clientId); await p.getByRole("group", { name: "Which workspace should it join?" }).waitFor(); await shot(p, "consent-many", "app", mode); });
      await capture(`app consent phone ${mode}`, async () => { await p.setViewportSize(PHONE); await shot(p, "consent-phone", "app", mode); });
      await p.close();
    }
  }
  await anon.close();
});
