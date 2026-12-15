// SPDX-License-Identifier: FSL-1.1-MIT
// Measured design check, app shell (docs/design-check.md): sidebar, header and account menu, the prototype against the
// app by computed style. Report-only unless DESIGN_CHECK_STRICT=1.
import { test } from "@playwright/test";
import { board, card, mcp, tokenAgent } from "./helpers.ts";
import { appGo, designCheck, protoAction, protoGo, seed } from "./design-check.ts";
import type { Screen } from "./design-check.ts";
import { DEFAULT_PROPS } from "./design-check-core.ts";
import type { Group } from "./design-check-core.ts";

const P = (...g: Group[]): Group[] => [...DEFAULT_PROPS, ...g];
const noBg = (...g: Group[]): Group[] => P(...g).filter((x) => x !== "background-color");
const dc = designCheck("shell");
test.describe.configure({ mode: "serial", retries: 0 });
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });

test("design check: shell", async ({ browser }) => {
  test.setTimeout(600e3);
  const s = await seed(browser);
  // 1.3.2: a second workspace with a new decision waiting on the owner, for the switcher's dot (prototype: Acme)
  const w2 = (await s.owner.api.post("/api/workspaces", { name: "Acme Consulting" })).json as { workspace: { id: string } };
  const b2 = await board(s.owner, w2.workspace.id, "Client discovery", { prefix: "CLI" });
  const k2 = await card(s.owner, b2.lists[0]!.id, "Competitor pricing");
  const a2 = await tokenAgent(s.owner, w2.workspace.id, "Research agent");
  const m2 = mcp(s.owner.ctx.request, a2.token);
  await m2.init();
  await m2.call("hello", { repo: "acme/discovery", branch: "main", board_id: "CLI" });
  const ask2 = await m2.call("ask_person", { card_id: k2.ref, question: "Compare against 5 direct competitors, or include 3 adjacent tools too?", options: [{ label: "5 direct only" }, { label: "5 direct + 3 adjacent" }], wait_seconds: 0 });
  if (ask2.error) console.warn(`design-check shell: ask_person: ${ask2.error}`);
  const screens: Screen[] = [
    { name: "sidebar and header", files: { ui: "src/web/ui/shell.tsx", proto: "prototype/screens/shell.js" }, proto: (p) => protoGo(p, "home"), app: (p) => appGo(p, "/app", ".side .wsbtn"), probes: [
      { id: "sidebar", proto: ".side", app: ".side", props: P("width") },
      { id: "sidebar logo row", proto: ".side .slogo", app: ".side .slogo", props: P("height") },
      { id: "workspace button", proto: ".side .wsbtn", app: ".side .wsbtn", props: P("height") },
      // avatar and workspace colours come from the data, so their backgrounds aren't compared
      { id: "workspace square", proto: ".side .wsq", app: ".side .wsq", props: noBg("width", "height") },
      { id: "workspace name", proto: ".side .wsbtn b", app: ".side .wsbtn b" },
      { id: "workspace role", proto: ".side .wsbtn .t1", app: ".side .wsbtn .rl" },
      { id: "news in another workspace dot", proto: ".side .wsbtn .dot.d-new", app: ".side .wsbtn .wsnew", props: P("width", "height") },
      { id: "nav item (current)", proto: ".side .nav.on", app: ".side .nav.active", props: P("height") },
      { id: "nav item", proto: ".side > .nav:not(.on)", app: ".side > .nav:not(.active)", props: P("height") },
      { id: "nav badge", proto: ".side .nav .badge", app: ".side .nav .nbadge2", props: P("height") },
      { id: "boards caption", proto: ".side .cap", app: ".side .cap" },
      { id: "board link", proto: ".side .bnav", app: ".side .sboard", props: P("height") },
      // 1.3.2: the ⋯ board menu button in the star's slot (shown on hover and focus; measured at rest)
      { id: "board menu button", proto: ".side .bnav .smore", app: ".side .sboards .smore", props: noBg("width", "height", "inset"), inset: { proto: ".bnav", app: "li" }, note: "its background shows on hover only" },
      { id: "header", proto: ".top", app: ".top", props: P("height") },
      { id: "search button", proto: ".top .sbtn", app: ".top .sbtn", props: P("width", "height") },
      { id: "search shortcut", proto: ".top .sbtn kbd", app: ".top .sbtn kbd" },
      { id: "header icon button", proto: ".top [data-v=notif]", app: ".top .bell", props: P("width", "height") },
      { id: "account avatar", proto: ".top .av", app: ".top .avbtn .av", props: noBg("width", "height") },
      { id: "page eyebrow", proto: "main .eyebrow", app: "main .eyebrow" },
      { id: "page title", proto: "main h1", app: "main h1", props: P("inset"), inset: { proto: "main", app: "main" } },
    ] },
    { name: "account menu", files: { ui: "src/web/ui/shell.tsx", proto: "prototype/screens/shell.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "pop", "user"); },
      app: async (p) => { await appGo(p, "/app", ".top .avbtn"); await p.getByRole("button", { name: /Account menu for/ }).click(); await p.locator(".pop").first().waitFor(); }, probes: [
      { id: "menu", proto: ".pop", app: ".pop", props: P("width") },
      { id: "menu name", proto: ".pop .lbl b", app: ".pop .lbl b" },
      { id: "menu caption", proto: (p) => p.locator(".pop .lbl").nth(1), app: (p) => p.locator(".pop .lbl").nth(1) },
      // the last item: the first one may hold the menu's focus highlight
      // the same item on both sides: the prototype's menu ends with its demo-only "View as" rows (22 px avatars)
      { id: "menu item", proto: (p) => p.locator(".pop .it").filter({ hasText: "Sign out" }), app: (p) => p.locator(".pop .mi").filter({ hasText: "Sign out" }), props: P("height") },
      { id: "theme switch", proto: ".pop .thsw", app: ".pop .thsw", props: P("width", "height") },
      { id: "menu separator", proto: ".pop hr", app: ".pop .sep", props: ["margin", "height"], note: "an <hr> in the prototype, a div in the app: only its space is compared" },
    ] },
    // 1.3.2: the sidebar's board menu, floating beside the sidebar (prototype boardMini in #popHost .sidepop)
    { name: "sidebar board menu", files: { ui: "src/web/ui/boards.tsx", proto: "prototype/screens/shell.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "pop", "sm:pay"); await p.locator("#popHost .sidepop").waitFor(); },
      app: async (p) => { await appGo(p, "/app", ".side .sboards .smore"); await p.locator(".side .sboards li").first().hover(); await p.locator(".side .sboards .smore").first().click(); await p.locator(".pop.sidepop").waitFor(); }, probes: [
      { id: "board menu", proto: "#popHost .sidepop", app: ".pop.sidepop", props: P("width") },
      { id: "board menu item", proto: (p) => p.locator("#popHost .sidepop .it").filter({ hasText: "Members and visibility" }), app: (p) => p.locator(".pop.sidepop .mi").filter({ hasText: "Members and visibility" }), props: P("height") },
      { id: "board menu danger item", proto: "#popHost .sidepop .it.danger", app: ".pop.sidepop .mi.danger", props: P("height") },
    ] },
    // 1.4.0: the workspace menu's count badges (prototype wspop .badge.b)
    { name: "workspace menu", files: { ui: "src/web/ui/shell.tsx", proto: "prototype/screens/shell.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "pop", "ws"); await p.locator(".wspop").waitFor(); },
      app: async (p) => { await appGo(p, "/app", ".side .wsbtn"); await p.locator(".side .wsbtn").click(); await p.locator(".wspop .wsbadge").first().waitFor(); }, probes: [
      { id: "workspace count badge", proto: ".wspop .badge.b", app: ".wspop .wsbadge", props: P("height") },
    ] },
    // 1.4.0: Create workspace opens the in-app dialog (prototype settings.js wsModal)
    { name: "create workspace", files: { ui: "src/web/ui/shell.tsx", proto: "prototype/screens/settings.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "wsModal"); await p.locator("form[data-f=saveWs]").waitFor(); },
      app: async (p) => { await appGo(p, "/app", ".side .wsbtn"); await p.locator(".side .wsbtn").click(); await p.getByRole("menuitem", { name: "Create workspace" }).click(); await p.locator("dialog[open] .nwname").waitFor(); }, probes: [
      { id: "dialog", proto: "form[data-f=saveWs]", app: "dialog[open]", props: P("width") },
      { id: "dialog title", proto: "form[data-f=saveWs] .mh b", app: "dialog[open] .dlgh h2" },
      { id: "name field", proto: "form[data-f=saveWs] input[name=wname]", app: "dialog[open] input[name=wname]", props: P("height") },
      { id: "address line", proto: "form[data-f=saveWs] .slugline", app: "dialog[open] .slugline" },
      { id: "what a workspace is", proto: "form[data-f=saveWs] p.t2", app: "dialog[open] p.small" },
      { id: "colour swatch", proto: "form[data-f=saveWs] .sw", app: "dialog[open] .sw", props: noBg("width", "height") },
      { id: "primary button", proto: "form[data-f=saveWs] .btn.pri", app: "dialog[open] .btn.pri", props: P("height") },
    ] },
    // 1.4.0: the shared alert confirm (prototype dialogs.js confirmModal), here Delete board from the board menu
    { name: "alert confirm", files: { ui: "src/web/ui/components/dialogs.tsx", proto: "prototype/components/dialogs.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "leaveWs"); await p.locator(".scrim.top2 .modal").waitFor(); },
      app: async (p) => { await appGo(p, "/app", ".side .sboards .smore"); await p.locator(".side .sboards li").first().hover(); await p.locator(".side .sboards .smore").first().click(); await p.locator(".pop.sidepop .mi.danger").click(); await p.locator("dialog.cfdlg[open]").waitFor(); }, probes: [
      { id: "confirm", proto: ".scrim.top2 .modal", app: "dialog.cfdlg", props: P("width") },
      { id: "confirm title", proto: ".scrim.top2 .modal b.t4", app: "dialog.cfdlg .cft" },
      { id: "confirm text", proto: ".scrim.top2 .modal .sub", app: "dialog.cfdlg .sub" },
      { id: "confirm action", proto: ".scrim.top2 .modal .btn.pri", app: "dialog.cfdlg .btn.solid", props: P("height") },
    ] },
  ];
  await dc.all(browser, s.owner, screens);
});
