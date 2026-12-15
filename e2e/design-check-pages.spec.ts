// SPDX-License-Identifier: FSL-1.1-MIT
// Measured design check, pages (docs/design-check.md): sign in, Home, the decisions list and the agents page, the
// prototype against the app by computed style. Report-only unless DESIGN_CHECK_STRICT=1.
import { test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { appGo, designCheck, PROTO, protoAction, protoGo, protoKb, seed } from "./design-check.ts";
import type { Screen } from "./design-check.ts";
import { DEFAULT_PROPS } from "./design-check-core.ts";
import { mcp } from "./helpers.ts";
import type { Group } from "./design-check-core.ts";

const P = (...g: Group[]): Group[] => [...DEFAULT_PROPS, ...g];
const dc = designCheck("pages");
test.describe.configure({ mode: "serial", retries: 0 });
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });

test("design check: pages", async ({ browser }) => {
  test.setTimeout(600e3);
  const s = await seed(browser);
  // the prototype's chat panel starts closed on these pages; close it if its saved state opened it
  const noChat = async (p: Page) => { const x = p.locator(".chatp, .chatpanel").getByRole("button", { name: "Close chat" }); if (await x.isVisible()) await x.click(); };
  const screens: Screen[] = [
    { name: "sign in", files: { ui: "src/web/ui/auth.tsx", proto: "prototype/screens/auth.js" }, signedOut: true, proto: async (p) => { await p.goto(`${PROTO}#signin`); await p.locator(".acard").waitFor(); },
      app: (p) => appGo(p, "/signin", ".acard"), probes: [
      { id: "sign-in page", proto: ".auth", app: ".auth" },
      { id: "sign-in card", proto: ".acard", app: ".acard", props: P("width") },
      { id: "logo", proto: ".acard .alogo", app: ".acard .alogo", props: P("height") },
      { id: "heading", proto: ".acard h1", app: ".acard h1" },
      { id: "Google button", proto: ".acard .gbtn", app: ".acard .gbtn", props: P("height"), note: "the app shows it only when Google sign-in is configured, which the e2e server isn't" },
      { id: "divider", proto: ".acard .or", app: ".acard .or", note: "shown with the Google button" },
      { id: "field label", proto: ".acard .f", app: ".acard .f" },
      { id: "input", proto: ".acard input.in", app: ".acard input.in", props: P("height") },
      { id: "primary button", proto: ".acard .btn.pri", app: ".acard .btn.pri", props: P("height") },
      { id: "footer", proto: ".afoot", app: ".afoot" },
    ] },
    // the system card (prototype .acard.sys) that the first-run setup and the invite used/expired pages share
    { name: "page not found", files: { ui: "src/web/ui/system.tsx", proto: "prototype/screens/system.js" }, signedOut: true, proto: async (p) => { await p.goto(`${PROTO}#404`); await p.locator(".acard.sys").waitFor(); },
      app: (p) => appGo(p, "/no-such-page", ".acard.sys"), probes: [
      { id: "system card", proto: ".acard.sys", app: ".acard.sys", props: P("width") },
      { id: "system icon", proto: ".acard.sys .aico", app: ".acard.sys .aico", props: P("height") },
      { id: "system heading", proto: ".acard.sys h1", app: ".acard.sys h1" },
      { id: "system text", proto: ".acard.sys .asub", app: ".acard.sys .asub" },
      { id: "system button", proto: ".acard.sys .btn.big", app: ".acard.sys .btn.big", props: P("height") },
    ] },
    // 1.5.1: session ended is the system card with the lock icon and one Sign in button (prototype sysBody 'session')
    { name: "signed out", files: { ui: "src/web/ui/auth.tsx", proto: "prototype/screens/system.js" }, signedOut: true, proto: async (p) => { await p.goto(`${PROTO}#session`); await p.locator(".acard.sys").waitFor(); },
      app: (p) => appGo(p, "/signin?expired=1", ".acard.sys"), probes: [
      { id: "signed out card", proto: ".acard.sys", app: ".acard.sys", props: P("width") },
      { id: "signed out icon", proto: ".acard.sys .aico", app: ".acard.sys .aico", props: P("height") },
      { id: "signed out heading", proto: ".acard.sys h1", app: ".acard.sys h1" },
      { id: "signed out text", proto: ".acard.sys .asub", app: ".acard.sys .asub" },
      { id: "signed out Sign in", proto: ".acard.sys .btn.pri.big", app: ".acard.sys .btn.pri.big", props: P("height") },
    ] },
    { name: "home", files: { ui: "src/web/ui/home.tsx", proto: "prototype/screens/home.js" }, proto: (p) => protoGo(p, "home"), app: async (p) => { await appGo(p, "/app", "main .wbox"); await noChat(p); }, probes: [
      { id: "decisions box", proto: "main .wbox", app: "main .wbox" },
      { id: "decision row", proto: ".wbox .drow", app: ".wbox .dhrow", props: P("height") },
      { id: "decision row time", proto: ".wbox .wage", app: ".wbox .wage" },
      { id: "board tile", proto: ".btile", app: ".btile", props: P("width", "height") },
      { id: "section heading", proto: "main section.stack > h2", app: "main h2.hsec" },
      // SPEC §11g item 14: Cards that need you
      { id: "needs-you box", proto: ".nybox .nylist", app: ".nybox .nylist" },
      { id: "needs-you row", proto: ".nylist .nyrow", app: ".nylist .nyrow", props: P("height") },
      { id: "needs-you id", proto: ".nyrow .nyref", app: ".nyrow .nyref" },
      { id: "needs-you title", proto: ".nyrow .nytitle", app: ".nyrow .nytitle" },
      { id: "needs-you due chip", proto: ".nyrow .chip", app: ".nyrow .chip" },
      { id: "needs-you list and board", proto: ".nyrow .nywhere", app: ".nyrow .nywhere" },
      // 1.3.2: the tile's ⋯ board menu button, in the star's slot (shown on hover and focus; measured at rest)
      { id: "tile menu button", proto: ".btile .tmore", app: ".btw .tmore", props: P("width", "height", "inset"), inset: { proto: ".btile", app: ".btw" } },
    ] },
    { name: "home tile menu", files: { ui: "src/web/ui/boards.tsx", proto: "prototype/screens/home.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "pop", "tm:s:pay"); await p.locator(".btile .bmini").waitFor(); },
      app: async (p) => { await appGo(p, "/app", ".btw .tmore"); await noChat(p); await p.locator(".btw").first().hover(); await p.locator(".btw .tmore").first().click(); await p.locator(".btw .bmini").waitFor(); }, probes: [
      { id: "tile menu", proto: ".btile .bmini", app: ".btw .bmini", props: P("width", "inset-top"), inset: { proto: ".tacts", app: ".tacts" } },
      { id: "tile menu item", proto: (p) => p.locator(".bmini .it").filter({ hasText: "Members and visibility" }), app: (p) => p.locator(".bmini .mi").filter({ hasText: "Members and visibility" }), props: P("height") },
      { id: "tile menu button (open)", proto: ".btile .tmore[aria-expanded=true]", app: ".btw .tmore[aria-expanded=true]", props: P("width", "height") },
    ] },
    // the phone screen below opens (and so reads) the decision; mark it unread again so the dark pass sees it new
    { name: "decisions", files: { ui: "src/web/ui/decisions.tsx", proto: "prototype/screens/decisions.js" }, proto: (p) => protoGo(p, "decisions"), app: async (p) => {
      for (const d of ((await s.owner.api.get(`/api/workspaces/${s.ws}/decisions`)).json.decisions ?? []) as { id: string }[]) await s.owner.api.post(`/api/decisions/${d.id}/read`, { read: false });
      await appGo(p, "/app/decisions", ".dlist .drow"); await noChat(p); }, probes: [
      { id: "decision list pane", proto: ".dsplit section.list", app: ".dlistp", props: P("width") },
      { id: "decision row", proto: ".dsplit .drow", app: ".dlist .drow", props: P("height") },
      { id: "decision title", proto: ".drow .dtitle", app: ".drow .dtl" },
      { id: "decision meta", proto: ".drow .dmeta", app: ".drow .dmeta" },
      { id: "decision number", proto: ".drow .dnum", app: ".drow .dnum" },
      { id: "unread dot", proto: ".drow .ddot", app: ".drow .udot", props: P("width", "height") },
    ] },
    { name: "agents", files: { ui: "src/web/ui/agents.tsx", proto: "prototype/screens/agents.js" }, proto: (p) => protoGo(p, "agents"), app: async (p) => { await appGo(p, "/app/agents", ".agtbl tbody tr"); await noChat(p); }, probes: [
      { id: "agents table", proto: ".agtbl", app: ".agtbl" },
      { id: "header cell", proto: ".agtbl th", app: ".agtbl th" },
      { id: "row cell", proto: ".agtbl tbody td", app: ".agtbl tbody td", props: P("height") },
      { id: "agent avatar", proto: ".agtbl tbody .s30", app: ".agtbl tbody .s30", props: P("width", "height") },
      { id: "row button", proto: ".agtbl .btn.sm", app: ".agtbl .btn.sm", props: P("height") },
    ] },
    // SPEC §11g item 1: Manage › Listen for messages, as the agent's owner, on the agent's own page (prototype act.manageAgent, the app's /app/agents/:id)
    { name: "agent listen box", files: { ui: "src/web/ui/agents.tsx", proto: "prototype/screens/agents.js" }, proto: async (p) => { await protoGo(p, "agents"); await protoKb(p, "k.ui.asAgentOwner=true;k.ui.modal=null;k.ui.view='agentpage';k.ui.editAgent='cc';k.ui.conn=null;k.render()"); await p.locator(".lbox").waitFor(); },
      app: async (p) => { await appGo(p, `/app/agents/${s.agent}`, ".lbox"); await noChat(p); }, probes: [
      { id: "listen box title", proto: ".lbox b.t2", app: ".lbox b.t2" },
      { id: "listen intro", proto: ".lbox > .t2.muted", app: ".lbox > .t2.muted" },
      { id: "listen option (chosen)", proto: ".lbox .lopt.on", app: ".lbox .lopt.on", props: P("height") },
      { id: "listen option", proto: ".lbox .lopt:not(.on)", app: ".lbox .lopt:not(.on)", props: P("height") },
      { id: "listen option hint", proto: ".lbox .lopt .t1", app: ".lbox .lopt .t1" },
      { id: "listen footnote", proto: ".lbox > .sample", app: ".lbox > .sample" },
    ] },
    // SPEC §11g item 10: the Memory tab's type chips (two types in use) and the type tag
    { name: "memory", files: { ui: "src/web/ui/memory.tsx", proto: "prototype/screens/memory.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "go8", "memory"); await p.locator(".memtypes").waitFor(); },
      app: async (p) => {
        for (const [title, type] of [["Ask before changing the schema", "rule"], ["Deploys go out on Tuesdays", "fact"]] as const) await s.owner.api.post(`/api/workspaces/${s.ws}/memory`, { title, type, scope: "workspace" });
        await appGo(p, "/app/agents/memory", ".memtypes .memchip"); await noChat(p); }, probes: [
      { id: "scope chip", proto: (p) => p.locator(".chipbtn[data-a=memF]").first(), app: ".memchips:not(.memtypes) .memchip", props: P("height") },
      { id: "type chip (Any, on)", proto: ".memtypes .chipbtn.on", app: ".memtypes .memchip.on", props: P("height") },
      { id: "type chip", proto: ".memtypes .chipbtn:not(.on)", app: ".memtypes .memchip:not(.on)", props: P("height") },
      { id: "type tag", proto: ".memrow .memtype", app: ".memrow .memtype" },
    ] },
    // 1.4.0: Manage agent's form as the prototype draws it: Owner, Boards, the "Sees N boards" line, Instructions,
    // the picture buttons under the status line and the Setup instructions box
    { name: "agent manage form", files: { ui: "src/web/ui/agents.tsx", proto: "prototype/screens/agents.js" }, proto: async (p) => { await protoGo(p, "agents"); await protoKb(p, "k.ui.asAgentOwner=true;k.ui.modal='settings';k.ui.set='agents';k.ui.editAgent='cc';k.render()"); await p.locator("form[data-f=saveAgent]").waitFor(); },
      app: async (p) => { await appGo(p, `/app/agents/${s.agent}`, ".mgform"); await noChat(p); }, probes: [
      { id: "setup instructions", proto: "details.box:has(> summary)", app: "details.mgsetup" },
      { id: "setup summary", proto: "details.box > summary", app: "details.mgsetup > summary" },
      { id: "picture button", proto: ".row.t2 > label.btn.sm", app: ".agpicacts .btn.sm", props: P("height") },
      { id: "form field label", proto: "form[data-f=saveAgent] label.f", app: ".mgform > label.f" },
      { id: "sees line", proto: "form[data-f=saveAgent] > div.t2", app: ".mgform > .mgsees" },
      { id: "sees label", proto: "form[data-f=saveAgent] > div.t2 > .sub", app: ".mgsees > .sub" },
      { id: "instructions", proto: "form[data-f=saveAgent] textarea[name=instr]", app: ".mgform textarea", props: P("height") },
    ] },
    // 1.4.0: the token path's Pick step, tiles in groups with the "Sign in" tag (prototype setAgents step 0)
    { name: "connect with a token", files: { ui: "src/web/ui/agents.tsx", proto: "prototype/screens/agents.js" }, proto: async (p) => { await protoGo(p, "agents"); await protoKb(p, "k.ui.modal='settings';k.ui.set='agents';k.ui.editAgent=null;k.ui.conn={step:0,token:true};k.render()"); await p.locator(".gtile .gtag").first().waitFor(); },
      app: async (p) => { await appGo(p, "/app/agents?connect=1", ".gtiles"); await p.getByRole("button", { name: "Custom agent or no browser? Use a token instead" }).click(); await p.locator(".gtile .gtag").first().waitFor(); }, probes: [
      { id: "client tile", proto: ".gtile:has(.gtag)", app: ".gtile:has(.gtag)", props: P("height") },
      { id: "sign-in tag", proto: ".gtile .gtag", app: ".gtile .gtag" },
      { id: "client icon", proto: ".gtile .gico", app: ".gtile .gico", props: P("width", "height") },
    ] },
    // 1.4.0: proposals waiting in the Memory tab as compact rows (prototype memoryView, item 12)
    { name: "memory proposals", files: { ui: "src/web/ui/proposal.tsx", proto: "prototype/screens/memory.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "go8", "memory"); await p.locator(".box.stack .memrow").first().waitFor(); },
      app: async (p) => {
        const m = mcp(s.owner.ctx.request, s.token); await m.init();
        await m.call("propose_memory", { title: "Keep amounts in minor units", type: "convention", why: "Amounts were converted twice.", scope: "workspace" });
        await appGo(p, "/app/agents/memory", ".mempend .memrow"); await noChat(p); }, probes: [
      { id: "proposals box", proto: "div.box.stack:has(> .memrow)", app: ".mempend" },
      { id: "proposal row", proto: "div.box.stack > .memrow", app: ".mempend .memrow" },
      { id: "proposal type tag", proto: "div.box.stack > .memrow .memtype", app: ".mempend .memrow .memtype" },
      { id: "proposal meta", proto: "div.box.stack > .memrow .memmeta", app: ".mempend .memrow .memmeta" },
      { id: "proposal Add", proto: "div.box.stack > .memrow .btn.pri", app: ".mempend .memrow .btn.pri", props: P("height") },
    ] },
    // SPEC §11g item 5: Manage › Callback URL, not set, as the agent's owner
    { name: "agent callback box", files: { ui: "src/web/ui/agents.tsx", proto: "prototype/screens/agents.js" }, proto: async (p) => { await protoGo(p, "agents"); await protoKb(p, "k.ui.asAgentOwner=true;k.ui.modal='settings';k.ui.set='agents';k.ui.editAgent='cc';k.render()"); await p.locator(".cbbox .cbadd").waitFor(); },
      app: async (p) => { await appGo(p, `/app/agents/${s.agent}`, ".cbbox .cbadd"); await noChat(p); }, probes: [
      { id: "callback box", proto: ".cbbox", app: ".cbbox" },
      { id: "callback title", proto: ".cbbox b.t2", app: ".cbbox b.t2" },
      { id: "callback intro", proto: ".cbbox > .t2.muted", app: ".cbbox > .t2.muted" },
      { id: "callback field", proto: ".cbbox .cbadd .in", app: ".cbbox .cbadd .in", props: P("height") },
      { id: "callback save", proto: ".cbbox .cbadd .btn", app: ".cbbox .cbadd .btn", props: P("height") },
      { id: "callback hint", proto: ".cbbox > .sample", app: ".cbbox > .sample" },
    ] },
    // 1.4.0: the Discussion box with its paperclip (focused, so the buttons show) on a desktop decision
    { name: "decision discussion", files: { ui: "src/web/ui/decisions.tsx", proto: "prototype/screens/decisions.js" }, proto: async (p) => { await protoGo(p, "dec-d3"); await p.locator(".cform textarea").first().focus(); },
      app: async (p) => { await appGo(p, "/app/decisions", ".dlist .drow"); await noChat(p); await p.locator(".dlist .drow").first().click(); await p.locator(".dcform textarea").focus(); await p.waitForTimeout(300); }, probes: [
      { id: "comment box", proto: ".cform textarea", app: ".dcform textarea", props: P("height") },
      { id: "comment button", proto: ".cform .cbtns .btn.pri", app: ".dcform .cbtns .btn.pri", props: P("height") },
      { id: "attach button", proto: ".cform .cattach", app: ".dcform .cattach", props: P("width", "height") },
    ] },
    // 1.4.0: Manage views, the selected row with its move buttons
    { name: "manage views", files: { ui: "src/web/ui/decisions.tsx", proto: "prototype/screens/decisions.js" }, proto: async (p) => { await protoGo(p, "decisions"); await protoAction(p, "manageViews", ""); await p.locator(".vm-row.on").waitFor(); },
      app: async (p) => { await appGo(p, "/app/decisions", ".dlist .drow"); await noChat(p); await p.locator(".dview").click(); await p.getByRole("menuitem", { name: "Manage views" }).click(); await p.locator(".vm-row.on").waitFor(); }, probes: [
      { id: "selected view row", proto: ".vm-row.on", app: ".dvl .vm-row.on", props: P("height") },
      { id: "move button", proto: ".vm-move .btn", app: ".vm-move .btn", props: P("width", "height") },
    ] },
    // 1.3.2: decision options stack into rows at phone width (prototype .otbl at ≤760 px). Last: it leaves the pages
    // at 390 px, and each mode opens fresh pages at 1280×800
    { name: "decision options (phone)", files: { ui: "src/web/ui/decisions.tsx", proto: "prototype/screens/decisions.js" }, proto: async (p) => { await p.setViewportSize({ width: 390, height: 800 }); await protoGo(p, "dec-d3"); await p.locator(".otbl tbody tr").first().waitFor(); },
      app: async (p) => { await p.setViewportSize({ width: 390, height: 800 }); await appGo(p, "/app/decisions", ".dlist .drow"); await p.locator(".dlist .drow").first().click(); await p.locator(".dopts tbody tr").first().waitFor(); await p.waitForTimeout(300); }, probes: [
      { id: "options box", proto: "section.box.dopts", app: "section.dobox", props: P("width", "inset-left"), inset: { proto: "main", app: "main" } },
      { id: "option row", proto: ".otbl tbody tr", app: ".dopts tbody tr", props: P("width") },
      { id: "option label cell", proto: ".otbl tbody td:first-child", app: ".dopts tbody th" },
      { id: "option value cell", proto: ".otbl tbody td:nth-child(2)", app: ".dopts tbody td" },
    ] },
  ];
  await dc.all(browser, s.owner, screens);
});
