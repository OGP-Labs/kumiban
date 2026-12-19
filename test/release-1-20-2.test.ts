// SPDX-License-Identifier: FSL-1.1-MIT
// 1.20.2: fixes from a file-by-file UI/UX audit. Board links after Copy board and the two Undo actions use the readable
// board address; every popover menu shares one keyboard behaviour (components/menus.tsx); the custom Select skips
// disabled options; the workspace list carries its plan when billing is on; the landing page shows a no-contact
// stand-in only in place of the mail link it stands in for.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enabledFrom, menuStep } from "../src/web/ui/lib/menu-keys.ts";
import { landingHtml } from "../src/server/web.ts";
import { readEnv } from "../src/server/env.ts";
import { APP_URL, harness, setUp } from "./helpers.ts";

const ui = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "../src/web/ui", f), "utf8");

test("Copy board and Undo (move, archive) open the board by its readable address, never /boards/<uuid>", () => {
  for (const f of fs.readdirSync(path.join(import.meta.dirname, "../src/web/ui")).filter((x) => x.endsWith(".tsx"))) {
    assert.doesNotMatch(ui(f), /\/boards\/\$\{/, `${f} builds a /boards/<id> web address; the board route is /b/<PREFIX>`);
  }
  assert.match(ui("boards.tsx"), /copyBoard<\{ board: BoardRef \}>\(b\.id\); await reload\(\); nav\(boardHref\(r\.board\)\); toast\("Board duplicated"\)/);
  const board = ui("board.tsx");
  assert.match(board, /nav\(boardHref\(r\.board\)\); toast\("Board duplicated"\)/);
  // a move back may change the prefix (a clash in the other workspace), so Undo uses the prefix the server returns
  assert.match(board, /undoBoardMove<\{ board: \{ prefix: string \} \}>\(b\.id, \{ undoId: undo\.id \}\)\.then\(\(r\) => boards\.reload\(\)\.then\(\(\) => nav\(boardHref\(r\.board\)\)\), \(e: unknown\)/);
  assert.match(board, /saveBoard\(b\.id, \{ archived: false \}\)\.then\(\(\) => \{ void boards\.reload\(\); nav\(boardHref\(b\)\); \}/);
});

test("menus: ↑/↓ wrap over the items, and from outside the list go to the first or last", () => {
  const items = ["a", "b", "c"];
  assert.equal(menuStep(items, "a", "ArrowDown"), "b");
  assert.equal(menuStep(items, "c", "ArrowDown"), "a");
  assert.equal(menuStep(items, "a", "ArrowUp"), "c");
  assert.equal(menuStep(items, null, "ArrowDown"), "a");
  assert.equal(menuStep(items, "x", "ArrowUp"), "c");
  assert.equal(menuStep(items, "a", "Enter"), undefined);
  assert.equal(menuStep([], null, "ArrowDown"), undefined);
});

test("menus: one implementation; the card's popovers and the decision ⋯ menu use it (SPEC §10)", () => {
  const dir = path.join(import.meta.dirname, "../src/web/ui");
  const defs = fs.readdirSync(dir).filter((f) => f.endsWith(".tsx") && /function useMenu\b/.test(ui(f)));
  assert.deepEqual(defs, [], "useMenu lives in components/menus.tsx only");
  const cd = ui("card-detail.tsx");
  for (const open of ['pop === "status"', 'pop === "more"', 'openPop === "add"', 'openPop === "pri"']) assert.ok(cd.includes(`useMenuKeys(${open}`) || cd.includes(`useMenuKeys<HTMLSpanElement>(${open}`), open);
  assert.match(cd, /function OwnerPill[\s\S]*?useMenuKeys<HTMLSpanElement>\(open, \(\) => setOpen\(false\)/);
  for (const m of ["mStatus", "mMore", "mAdd", "mPri"]) assert.ok(cd.includes(`ref={${m}.box}`) && cd.includes(`ref={${m}.btn}`), m);
  const dec = ui("decisions.tsx");
  assert.match(dec, /const mm = useMenuKeys\(menu, \(\) => setMenu\(false\)\)/);
  assert.match(dec, /<div ref=\{mm\.box\}[^>]*onKeyDown=\{mm\.onKeyDown\}>\s*<button ref=\{mm\.btn\}[^>]*dmore/);
});

test("Select: ↑/↓/Home/End skip disabled options and stay put when there is none", () => {
  const o = [{}, { disabled: true }, {}, { disabled: true }];
  assert.equal(enabledFrom(o, 1, 1, 0), 2, "↓ from 0 jumps over the disabled 1");
  assert.equal(enabledFrom(o, 3, 1, 2), 2, "↓ from the last enabled stays");
  assert.equal(enabledFrom(o, 1, -1, 2), 0, "↑ from 2 jumps over 1");
  assert.equal(enabledFrom(o, o.length - 1, -1, 0), 2, "End lands on the last enabled");
  assert.equal(enabledFrom([{ disabled: true }, {}], 0, 1, 1), 1, "Home lands on the first enabled");
});

test("landing: with the invite form on and no contact address, Request an invite has no Host it yourself beside it", () => {
  const strip = (h: string) => h.replace(/\s+/g, " ");
  const form = strip(landingHtml(readEnv({ APP_URL, BILLING_ENABLED: "false", SOURCE_URL: "https://git.test/kb", TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret" }), null));
  assert.match(form, /href="#request-invite"/);
  assert.ok(!form.includes(">Host it yourself</a>"), "no second primary button next to Request an invite");
  assert.ok(!form.includes("mailto:") && !form.includes("data-no-contact") && !form.includes("\u0000"));
  assert.match(form, /See the code on GitHub/, "the final CTA's Book a demo stand-in still shows");
  const mail = strip(landingHtml(readEnv({ APP_URL, BILLING_ENABLED: "false", SOURCE_URL: "https://git.test/kb" }), null));
  assert.match(mail, /<a href="https:\/\/git\.test\/kb" target="_blank"[^>]*>Host it yourself<\/a>/, "form off: the stand-in replaces the removed mail link");
});

test("the workspace list carries its plan when billing is on (switcher, Settings › Workspace), not when it is off", async () => {
  const on = await harness({ billingEnabled: true, billingExemptDomains: [] });
  const { b, workspaceId } = await setUp(on);
  await b.post(`/api/workspaces/${workspaceId}/boards`, { name: "Payments", prefix: "PAY" });
  const w = (await b.get("/api/me")).json.workspaces.find((x: { id: string }) => x.id === workspaceId);
  assert.equal(w.plan, "free");
  assert.equal(typeof w.planBoards, "number");
  assert.ok(w.planBoards >= 1);
  const off = await harness();
  const s = await setUp(off);
  const w2 = (await s.b.get("/api/me")).json.workspaces[0];
  assert.equal(w2.plan, undefined);
  assert.equal(w2.planBoards, undefined);
});

test("small fixes stay fixed (source checks)", () => {
  assert.match(ui("shell.css"), /\.bbanner>svg\{color:var\(--sub\);/, "the billing banner icon is not an action: --sub");
  assert.match(ui("decisions.css"), /\.mdrec-h svg\{color:var\(--sub\)\}/, "recommendation boxes never take the accent");
  assert.match(ui("card-detail.css"), /\.stream \.mfile:hover\{border-color:var\(--line-strong\);/, "hover borders are neutral");
  assert.match(ui("hand-off.css"), /\.unpk\{margin:var\(--s-md\) 0 var\(--s-sm\) 38px;/);
  assert.match(ui("import.css"), /\.imcenter \.aico\{/, "the sunk icon tile is scoped to the import centre");
  assert.doesNotMatch(ui("import.css"), /(^|\})\.aico\{/);
  assert.doesNotMatch(ui("board.css"), /\.addl \.in:focus\{border-color:var\(--acc\)/);
  assert.doesNotMatch(ui("auth.css") + ui("settings.css"), /var\(--t2\)/, "--t2 is not an app token");
  const board = ui("board.tsx");
  assert.match(board, /\{!data\.board\.readOnly && !data\.board\.archivedAt && <div ref=\{m\.box\}/, "no list menu on a read-only board");
  assert.match(board, /\{!data\.board\.readOnly && !data\.board\.archivedAt && <button type="button" className="cdone"/, "no complete ring on a read-only board");
  assert.match(ui("board-share.tsx"), /failed \? <LoadError kind="rows"/, "a failed archive load is an error, not an empty list");
  assert.match(ui("search.tsx"), /\{failed && <LoadError kind="rows"/);
  assert.match(ui("memory-form.tsx"), /<span className="ferr" id="memTitleErr" role="alert">Give it a title\.<\/span>/);
  assert.match(ui("consent.tsx"), /e\.status === 404 \? \{ kind: "expired" \} : \{ kind: "failed" \}/);
  assert.match(ui("agents.tsx"), /d\.cards\.length === 1 \? "card" : "cards"/);
  assert.doesNotMatch(ui("decisions.tsx"), /className="xmenu mentions"/, "one @ picker (MentionPop) for cards and decisions");
  assert.doesNotMatch(ui("decisions.tsx"), /target="_blank" rel="noopener noreferrer"( aria-label=\{`Open| ><PI n="clip")/, "decision files open in the viewer");
});
