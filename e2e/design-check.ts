// SPDX-License-Identifier: FSL-1.1-MIT
// The measured design check (docs/design-check.md): open a screen in prototype/index.html and in the app, read the
// computed styles and geometry of matching elements (probes), and record every difference beyond tolerance. The pure
// parts (token names, comparing, the report) are in e2e/design-check-core.ts.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";
import { BASE, card, context, invite, mcp, team, tokenAgent } from "./helpers.ts";
import type { Person } from "./helpers.ts";
import { COLOUR_GROUPS, COMPUTED, DEFAULT_PROPS, applyAllow, checkAllow, compare, counts, normalise, report, tokenMap, tokenNames, unusedAllow } from "./design-check-core.ts";
import type { AreaResult, Group, ProbeResult, Raw, TokenMap } from "./design-check-core.ts";

export const OUT = path.resolve("test-results/design-check");
export const PROTO = `file://${path.resolve("prototype/index.html")}`;
export const VIEW = { width: 1280, height: 800 };
// differences accepted on purpose, each with its reason (docs/design-check.md "The allow-list")
export const ALLOW = path.resolve("e2e/design-check-allow.json");
export type Mode = "light" | "dark";
const TOL = Number(process.env.DESIGN_CHECK_TOLERANCE || 1);

type Target = string | ((p: Page) => Locator);
// inset: distance from this element's edges to its parent's (or to the closest ancestor matching the selector)
// files: the ui file that draws the screen and the prototype file it is compared with (docs/web-structure.md); a probe
// whose element another file draws names its own pair
export interface Files { ui: string; proto: string }
export interface Probe { id: string; proto: Target; app: Target; props?: Group[]; note?: string; inset?: { proto?: string; app?: string }; files?: Files }
// signedOut: the app side opens in a browser with no session (sign-in pages)
export interface Screen { name: string; files: Files; proto: (p: Page) => Promise<void>; app: (p: Page) => Promise<void>; probes: Probe[]; signedOut?: boolean }

// the first visible match: hidden copies (a phone-only button, a closed menu) are passed over
const loc = (p: Page, t: Target) => (typeof t === "string" ? p.locator(t).filter({ visible: true }) : t(p)).first();

// read one element: every computed longhand, its size, and its inset within the parent (or a named ancestor)
export async function measure(l: Locator, ancestor?: string): Promise<Raw> {
  await l.waitFor({ state: "attached", timeout: 4e3 });
  return normalise(await l.evaluate((el, [props, anc]) => {
    const cs = getComputedStyle(el);
    const out: Record<string, string> = {};
    for (const p of props as string[]) out[p] = cs.getPropertyValue(p);
    const r = el.getBoundingClientRect();
    out.width = `${r.width}px`; out.height = `${r.height}px`;
    const parent = (anc ? el.parentElement?.closest(anc as string) : el.parentElement) as Element | null;
    if (parent) {
      const q = parent.getBoundingClientRect();
      out["inset-top"] = `${r.top - q.top}px`; out["inset-left"] = `${r.left - q.left}px`;
      out["inset-right"] = `${q.right - r.right}px`; out["inset-bottom"] = `${q.bottom - r.bottom}px`;
    }
    return out;
  }, [COMPUTED as readonly string[], ancestor ?? ""] as const));
}

// design/tokens.css resolved in a blank page (System theme, the given colour scheme): every token that is a colour
export async function tokens(browser: Browser, mode: Mode): Promise<TokenMap> {
  const css = fs.readFileSync(path.resolve("design/tokens.css"), "utf8");
  const ctx = await browser.newContext({ colorScheme: mode });
  const p = await ctx.newPage();
  await p.setContent(`<style>${css}</style><div id="s" style="color: rgb(1, 2, 3)"><i></i></div>`);
  const resolved = await p.evaluate((names) => {
    const i = document.querySelector("#s i") as HTMLElement;
    const out: [string, string][] = [];
    for (const n of names) {
      i.style.color = `var(${n})`;
      const c = getComputedStyle(i).color;
      if (c !== "rgb(1, 2, 3)") out.push([n, c]); // not a colour: it fell back to the sentinel
    }
    return out;
  }, tokenNames(css));
  await ctx.close();
  return tokenMap(resolved);
}

// one area: run each screen in both modes, measure, write test-results/design-check/<area>.json and the report
// the file pair a probe compares; both must exist, so a moved or renamed file fails the check instead of misreporting
function filesOf(s: Screen, p: Probe): Files {
  const f = p.files ?? s.files;
  for (const x of [f.ui, f.proto]) if (!fs.existsSync(path.resolve(x))) throw new Error(`design check: ${s.name} › ${p.id} names ${x}, which does not exist`);
  return f;
}

export function designCheck(area: string) {
  const probes: ProbeResult[] = [];
  const started = Date.now();
  const skip = (s: Screen, mode: Mode, why: string) => {
    for (const p of s.probes) probes.push({ id: p.id, screen: s.name, mode, files: filesOf(s, p), props: [], skipped: why, diffs: [], ...(p.note ? { note: p.note } : {}) });
    test.info().annotations.push({ type: "design-check-skip", description: `${area}: ${s.name} (${mode}): ${why}` });
  };
  const first = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 200);

  async function run(screens: Screen[], mode: Mode, proto: Page, appIn: Page, map: TokenMap, anon?: Page) {
    for (const s of screens) {
      const app = s.signedOut && anon ? anon : appIn;
      try { await s.proto(proto); } catch (e) { skip(s, mode, `prototype screen: ${first(e)}`); continue; }
      const design: (Raw | string)[] = [];
      for (const p of s.probes) design.push(await measure(loc(proto, p.proto), p.inset?.proto).catch((e: unknown) => `not in the prototype: ${first(e)}`));
      try { await s.app(app); } catch (e) { skip(s, mode, `app screen: ${first(e)}`); continue; }
      for (const [i, p] of s.probes.entries()) {
        const props = mode === "dark" ? (p.props ?? DEFAULT_PROPS).filter((g) => COLOUR_GROUPS.includes(g)) : (p.props ?? DEFAULT_PROPS);
        const base = { id: p.id, screen: s.name, mode, files: filesOf(s, p), props, ...(p.note ? { note: p.note } : {}) };
        const d = design[i]!;
        if (typeof d === "string") { probes.push({ ...base, skipped: d, diffs: [] }); continue; }
        const a = await measure(loc(app, p.app), p.inset?.app).catch((e: unknown) => `not in the app: ${first(e)}`);
        if (typeof a === "string") { probes.push({ ...base, skipped: a, diffs: [] }); continue; }
        probes.push({ ...base, design: d, app: a, diffs: compare(props, a, d, map, TOL) });
      }
    }
  }

  function finish(): AreaResult {
    const allow = checkAllow(JSON.parse(fs.readFileSync(ALLOW, "utf8")));
    const result: AreaResult = applyAllow({ area, ranAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), tolerancePx: TOL, probes }, allow);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${area}.json`), `${JSON.stringify(result, null, 2)}\n`);
    // the report covers every area whose JSON is in the folder, so areas run one at a time still add up to one report
    const all = fs.readdirSync(OUT).filter((f) => f.endsWith(".json")).sort().map((f) => applyAllow(JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8")) as AreaResult, allow));
    fs.writeFileSync(path.join(OUT, "report.md"), report(all, unusedAllow(all, allow)));
    const c = counts(result);
    console.log(`design check ${area}: ${c.probes} probes, ${c.measured} measured, ${c.skipped} skipped, ${c.diffs} differences, ${c.allowed} allowed, ${result.seconds}s`);
    // strict: any difference not on the allow-list fails the area (CI's design-check job runs strict)
    if (process.env.DESIGN_CHECK_STRICT === "1") expect(c.diffs, `design differences in ${area} that aren't on the allow-list: see test-results/design-check/report.md`).toBe(0);
    return result;
  }
  // every screen in light (layout, type, colour) and then dark (colour), at 1280×800 with reduced motion
  async function all(browser: Browser, owner: Person, screens: Screen[]) {
    const anonCtx = await context(browser, VIEW);
    for (const mode of ["light", "dark"] as Mode[]) {
      const map = await tokens(browser, mode);
      const ctx = await browser.newContext({ viewport: VIEW, colorScheme: mode, reducedMotion: "reduce" });
      const proto = await ctx.newPage();
      await offline(proto, BASE);
      const app = await owner.ctx.newPage();
      const anon = await anonCtx.newPage();
      for (const p of [app, anon]) { await p.setViewportSize(VIEW); await p.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" }); await offline(p, BASE); }
      await run(screens, mode, proto, app, map, anon);
      await ctx.close(); await app.close(); await anon.close();
    }
    await anonCtx.close();
    return finish();
  }
  return { run, finish, all };
}

// ---------------- the app's sample data ----------------
// A small copy of the prototype's sample workspace (Northwind Labs, board Payments v2 with its lists, a labelled card
// with an owner, an agent, a checklist and a waiting decision, a chat with that agent, a second person), through the
// public API and MCP. Problems are logged, not fatal: a screen that then can't open is recorded as skipped.
export interface Sample { owner: Person; ws: string; board: string; card: string; agent: string; token: string } // prefix, card ref, agent slug, its token
export async function seed(browser: Browser): Promise<Sample> {
  const { owner, ws } = await team(browser, "Northwind Labs");
  const warn = (what: string, r: { status: number; json: unknown }) => { if (r.status >= 300) console.warn(`design-check seed: ${what}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`); return r; };
  for (const b of ((await owner.api.get(`/api/workspaces/${ws}/boards`)).json.boards ?? []) as { id: string }[]) await owner.api.patch(`/api/boards/${b.id}`, { archived: true });
  const br = warn("board", await owner.api.post(`/api/workspaces/${ws}/boards`, { name: "Payments v2", prefix: "PAY", color: "#3343B8", template: "blank" }));
  const board = (br.json as { board: { id: string } }).board.id;
  await owner.api.put(`/api/boards/${board}/star`, {});
  const have = (await owner.api.get(`/api/boards/${board}`)).json as { lists: { id: string }[]; labels: { id: string }[] };
  const lists: string[] = [];
  for (const [i, name] of ["Backlog", "In progress", "Review", "Done"].entries()) {
    const l = have.lists[i];
    if (l) { await owner.api.patch(`/api/lists/${l.id}`, { name }); lists.push(l.id); }
    else lists.push(((warn("list", await owner.api.post(`/api/boards/${board}/lists`, { name })).json) as { list: { id: string } }).list.id);
  }
  const marek = await invite(browser, owner, ws, "member", { name: "Marek Novak" }).catch((e: unknown) => { console.warn(`design-check seed: invite: ${String(e).slice(0, 200)}`); return null; });
  const a = await tokenAgent(owner, ws, "Claude Code · Marek");
  // 1.23.0 (SPEC §11n item 3): a second agent, so the chat panel shows its list (one conversation opens straight in)
  await tokenAgent(owner, ws, "Spec writer");
  const m = mcp(owner.ctx.request, a.token);
  await m.init();
  const titles: [number, string][] = [[0, "Support partial refunds on split payments"], [0, "Receipt email redesign"], [0, "Payout reconciliation job"], [1, "Migrate webhook retries to queue-based worker"], [1, "Checkout: saved cards list"], [2, "3-D Secure challenge modal"], [3, "Currency rounding per ISO 4217"]];
  const ids: string[] = [];
  for (const [li, title] of titles) ids.push((await card(owner, lists[li]!, title)).id);
  const main = ids[0]!;
  warn("card fields", await owner.api.patch(`/api/cards/${main}`, { labelIds: have.labels.slice(0, 1).map((l) => l.id), ownerId: owner.id, dueDate: "2026-12-16", description: "Merchants need to refund one leg of a split payment without voiding the rest." }));
  if (marek) await owner.api.patch(`/api/cards/${ids[1]!}`, { ownerId: marek.id });
  await owner.api.put(`/api/cards/${main}/agents/${a.id}`);
  const cl = (await owner.api.post(`/api/cards/${main}/checklists`, { title: "Checklist" })).json as { checklist?: { id: string } };
  if (cl.checklist) for (const text of ["Acceptance criteria", "Fee handling rules", "API design"]) await owner.api.post(`/api/checklists/${cl.checklist.id}/items`, { text });
  const ref = ((await owner.api.get(`/api/cards/${main}`)).json as { card?: { ref?: string } }).card?.ref ?? "PAY-1";
  const ask = await m.call("ask_person", { card_id: ref, question: "Partial refunds: refund fees proportionally, or keep them?", columns: [{ key: "cost", name: "Cost" }], options: [{ label: "Refund proportionally", recommended: true, values: { cost: "Fees come back to the buyer" } }, { label: "Keep the fees", values: { cost: "Buyers may complain" } }], wait_seconds: 0 });
  if (ask.error) console.warn(`design-check seed: ask_person: ${ask.error}`);
  warn("chat", await owner.api.post(`/api/workspaces/${ws}/chat/${a.id}/messages`, { body: "Can you send me the retry policy draft?", boardId: board }));
  const say = await m.call("send_message", { body: "Here is the draft. The retry policy caps at 24 hours." });
  if (say.error) console.warn(`design-check seed: send_message: ${say.error}`);
  warn("chat", await owner.api.post(`/api/workspaces/${ws}/chat/${a.id}/messages`, { body: "Thanks, can you check the load test numbers too?", boardId: board }));
  warn("comment", await owner.api.post(`/api/cards/${main}/comments`, { body: "Branch is up, draft PR next." }));
  // 1.3.3: a non-image attachment, so the card shows a file type tile
  const bytes = Buffer.from("- retry inline\n+ enqueue retry\n");
  const up = warn("attachment", await owner.api.post(`/api/cards/${main}/attachments`, { fileName: "worker.ts.diff", mime: "text/x-diff", size: bytes.byteLength })).json as { attachment?: { id: string }; upload?: { url: string } };
  if (up.attachment && up.upload) {
    const url = up.upload.url.startsWith("http") ? up.upload.url : `${BASE}${up.upload.url}`;
    await owner.ctx.request.fetch(url, { method: "PUT", headers: { origin: BASE, "content-type": "text/x-diff" }, data: bytes });
    warn("attachment complete", await owner.api.post(`/api/attachments/${up.attachment.id}/complete`));
  }
  // short addresses only (1.3.2): the board by prefix, the card by ref, the agent by slug
  return { owner, ws, board: "PAY", card: ref, agent: a.slug, token: a.token };
}
// run code against the prototype's state through its test hook (window.__kb: { ui, act, S, render })
export async function protoKb(p: Page, code: string) {
  await p.waitForFunction(() => typeof (window as unknown as { __kb?: unknown }).__kb === "function");
  await p.evaluate((code) => { (window as unknown as { __kb: (f: (k: unknown) => void) => void }).__kb((k) => { new Function("k", code)(k); }); }, code);
  await p.waitForTimeout(500);
}
// open an app route and wait for an element
export async function appGo(p: Page, url: string, ready: string) {
  await p.goto(url);
  await p.locator(ready).first().waitFor({ timeout: 15e3 });
  await p.waitForTimeout(300);
}

// requests leave the machine only to the app (the prototype's web fonts are blocked, as in the fidelity specs)
export async function offline(p: Page, base: string) {
  await p.route(/^https?:\/\//, (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()));
}
// the prototype runs any action named by data-a/data-v through its own click handler (as the fidelity specs do)
export async function protoAction(p: Page, a: string, v = "") {
  await p.evaluate(([a, v]) => {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.a = a!; if (v) b.dataset.v = v; b.style.position = "fixed"; b.style.left = "-99px";
    document.body.appendChild(b); b.click(); b.remove();
  }, [a, v]);
  await p.waitForTimeout(350);
}
// a fresh copy of the prototype's sample data at a hash route
export async function protoGo(p: Page, hash: string) {
  await p.goto(`${PROTO}#${hash}`);
  await p.evaluate(() => { try { localStorage.clear(); } catch { /* file:// storage may be off */ } });
  await p.reload();
  await p.waitForTimeout(400);
}
