// SPDX-License-Identifier: FSL-1.1-MIT
// Measured design check, board (docs/design-check.md): list column, card face, add card and the card detail, the
// prototype against the app by computed style. Report-only unless DESIGN_CHECK_STRICT=1.
import { test } from "@playwright/test";
import { appGo, designCheck, protoAction, protoGo, protoKb, seed } from "./design-check.ts";
import { mcp, tokenAgent } from "./helpers.ts";
import type { Screen } from "./design-check.ts";
import { DEFAULT_PROPS } from "./design-check-core.ts";
import type { Group } from "./design-check-core.ts";

const P = (...g: Group[]): Group[] => [...DEFAULT_PROPS, ...g];
const dc = designCheck("board");
test.describe.configure({ mode: "serial", retries: 0 });
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });

test("design check: board", async ({ browser }) => {
  test.setTimeout(600e3);
  const s = await seed(browser);
  // 1.4.0: a live session on the board, so the header shows the session pill (prototype boardWorking)
  const ag = await tokenAgent(s.owner, s.ws, "Claude Code · Pill");
  const pm = mcp(s.owner.ctx.request, ag.token);
  await pm.init();
  await pm.call("hello", { repo: "acme/pill", board_id: s.board });
  const board = (p: Parameters<Screen["app"]>[0]) => appGo(p, `/app/b/${s.board}`, ".colm .card");
  const cardDlg = (p: Parameters<Screen["app"]>[0]) => appGo(p, `/app/card/${s.card}`, "dialog[open] .ttlrow");
  const screens: Screen[] = [
    { name: "board", files: { ui: "src/web/ui/board.tsx", proto: "prototype/screens/board.js" }, proto: (p) => protoGo(p, "board-pay"), app: board, probes: [
      { id: "list column", proto: ".colm", app: ".colm", props: P("width") },
      { id: "list header", proto: ".colh", app: ".colh", props: P("height") },
      { id: "list name", proto: ".colh .n", app: ".colh .n" },
      { id: "list count", proto: ".colh .c", app: ".colh .c" },
      { id: "list actions button", proto: ".colh .addc", app: ".colh .colmenu", props: P("width", "height") },
      { id: "card list", proto: ".clist", app: ".clist" },
      { id: "card face", proto: ".card", app: ".card", props: P("width", "inset"), inset: { proto: ".colm", app: ".colm" } },
      { id: "card title", proto: ".card .ctitle", app: ".card .ctitle" },
      { id: "card badges", proto: ".card .badges", app: ".card .badges" },
      { id: "card badge", proto: ".card .badge2", app: ".card .badge2", props: P("height") },
      { id: "card avatar", proto: ".card .avstack .av", app: ".card .avstack .av", props: P("width", "height").filter((g) => g !== "background-color"), note: "avatar colours come from the data" },
      { id: "add card button", proto: ".colfoot .addc", app: ".colfoot .addc", props: P("height") },
      // 1.4.0: the decision chip is a button that opens the decision; the session pill (prototype .bwork)
      { id: "decision chip", proto: ".card button.b-dec", app: ".card button.b-dec", props: P("height") },
      { id: "session pill", proto: ".bhead .bwork", app: ".bhead .bwork", props: P("height") },
    ] },
    // 1.4.0: List actions › WIP limit is an inline number field (prototype colMenu)
    { name: "list actions", files: { ui: "src/web/ui/board.tsx", proto: "prototype/screens/board.js" }, proto: async (p) => { await protoGo(p, "board-pay"); await p.locator(".colh .addc").first().click(); await p.locator(".pop input[data-c=wip]").waitFor(); },
      app: async (p) => { await board(p); await p.locator(".colh .colmenu").first().click(); await p.getByRole("spinbutton", { name: "WIP limit" }).waitFor(); }, probes: [
      { id: "WIP limit field", proto: ".pop input[data-c=wip]", app: ".pop input[aria-label='WIP limit']", props: P("width", "height") },
    ] },
    // 1.4.0: Board menu › Linked repository (prototype repoModal + repoField)
    { name: "linked repository", files: { ui: "src/web/ui/board-settings.tsx", proto: "prototype/screens/board-settings.js" }, proto: async (p) => { await protoGo(p, "board-pay"); await protoKb(p, "k.act.repoOpen('pay')"); await p.locator("#repoSel").waitFor(); },
      app: async (p) => { await board(p); await p.getByRole("button", { name: "Board menu" }).click(); await p.getByRole("menuitem", { name: /Linked repository/ }).click(); await p.locator("dialog[open] .repof input").waitFor(); }, probes: [
      { id: "repository intro", proto: ".modal.tiny p.t2", app: "dialog[open] p.t2" },
      { id: "repository input", proto: "#repoSel", app: "dialog[open] .repof input", props: P("height") },
    ] },
    { name: "add card", files: { ui: "src/web/ui/board.tsx", proto: "prototype/screens/board.js" }, proto: async (p) => { await protoGo(p, "board-pay"); await p.locator(".colfoot .addc").first().click(); await p.locator(".colfoot textarea").first().waitFor(); },
      app: async (p) => { await board(p); await p.locator(".colfoot .addc").first().click(); await p.locator(".colfoot textarea").first().waitFor(); }, probes: [
      // the prototype wraps the form in .colfoot and the app makes the form .colfoot, so the field's place in the list
      // column is compared rather than either wrapper's padding (left edge only: its top follows the cards above it)
      { id: "add card title field", proto: ".colfoot textarea", app: ".colfoot textarea", props: P("height", "width", "inset-left"), inset: { proto: ".colm", app: ".colm" } },
      { id: "add card button (primary)", proto: ".colfoot .btn.pri", app: ".colfoot .btn.pri", props: P("height") },
    ] },
    { name: "card detail", files: { ui: "src/web/ui/card-detail.tsx", proto: "prototype/screens/card-detail.js" }, proto: (p) => protoGo(p, "card-PAY-142"), app: cardDlg, probes: [
      { id: "card dialog", proto: ".modal.cardm", app: "dialog.carddlg", props: P("width") },
      { id: "card dialog header", proto: ".cardm .mh", app: ".carddlg .mh", props: P("height") },
      { id: "title row", proto: ".ttlrow", app: ".ttlrow" },
      { id: "title", proto: ".ttlrow textarea", app: (p) => p.locator(".ttlrow textarea, .ttlrow h2, .ttlrow input").first() },
      { id: "action row", proto: ".cm .acts", app: ".cm .acts" },
      { id: "action button", proto: ".cm .acts .btn", app: ".cm .acts .btn", props: P("height") },
      { id: "fields", proto: ".cm .fields", app: ".cm .fields" },
      { id: "section", proto: ".cm .sec2", app: ".cm .sec2" },
      { id: "main column", proto: ".cm .l", app: ".cm .l" },
      { id: "side column", proto: ".cm aside.r", app: ".cm aside.r", props: P("width") },
      { id: "comment field", proto: ".cm aside.r textarea", app: ".cm aside.r textarea", props: P("height") },
      // 1.3.3 (SPEC §11g item 9): the type tile of a non-image attachment
      { id: "file type tile", proto: ".cm .arow .th .ftile", app: ".cm .arow .th .ftile", props: P("width", "height") },
      { id: "file type tile extension", proto: ".cm .arow .th .ftile b", app: ".cm .arow .th .ftile b" },
      // 1.4.0: the list button that opens "Move card", and People's "+ Add people" chip button
      { id: "list button", proto: ".cardm .mh > .rel > .btn", app: ".carddlg .mhlistbtn", props: P("height") },
      { id: "add people button", proto: ".cm .fields [data-v=cm-people]", app: ".cm .fields .addppl", props: P("height") },
    ] },
    // 1.4.0: the description editor (prototype descEditor): the frame, toolbar, a toolbar button, Write / Preview,
    // the textarea and the footer
    { name: "description editor", files: { ui: "src/web/ui/card-detail.tsx", proto: "prototype/screens/card-detail.js" },
      proto: async (p) => { await protoGo(p, "card-PAY-142"); await p.locator(".cm .descv, .cm .descempty").first().click(); await p.locator(".mded .mdta").waitFor(); },
      app: async (p) => { await cardDlg(p); await p.locator(".cm .descv, .cm .descempty").first().click(); await p.locator(".mded .mdta").waitFor(); }, probes: [
      { id: "editor frame", proto: ".cm .mded", app: ".cm .mded" },
      { id: "editor toolbar", proto: ".mded .mdbar", app: ".mded .mdbar" },
      { id: "toolbar button", proto: ".mdbar .mdb", app: ".mdbar .mdb", props: P("width", "height") },
      { id: "write / preview", proto: ".mdbar .mdseg", app: ".mdbar .mdseg" },
      { id: "write tab", proto: ".mdseg button.on", app: ".mdseg button.on" },
      { id: "description textarea", proto: ".mded .mdta", app: ".mded .mdta", props: P("height") },
      { id: "editor footer", proto: ".cm .mdfoot", app: ".cm .mdfoot" },
    ] },
    // 1.3.2: Board menu › Name, colour and visibility, with the card id prefix (prototype boardModal "Edit board"; its
    // New board override passes through when ui.editBoard is set)
    { name: "edit board", files: { ui: "src/web/ui/board-settings.tsx", proto: "prototype/screens/board-settings.js" }, proto: async (p) => { await protoGo(p, "board-pay"); await protoKb(p, "k.ui.editBoard='pay';k.act.boardModal('pay')"); await p.locator("form.modal input[name=prefix]").waitFor(); },
      app: async (p) => { await board(p); await p.getByRole("button", { name: "Board menu" }).click(); await p.getByRole("menuitem", { name: "Name, colour and visibility" }).click(); await p.locator("dialog[open] .ebprefix").waitFor(); }, probes: [
      { id: "prefix field", proto: (p) => p.locator("form.modal label.f").filter({ has: p.locator("input[name=prefix]") }), app: (p) => p.locator("dialog[open] label.f").filter({ has: p.locator(".ebprefix") }) },
      { id: "prefix input", proto: "form.modal input[name=prefix]", app: "dialog[open] .ebprefix", props: P("width", "height") },
      { id: "name input", proto: "form.modal input[name=bname]", app: "dialog[open] label.f input:not(.ebprefix)", props: P("width", "height") },
    ] },
    // 1.5.1: the card's Delete confirm is the shared alert confirm (prototype dialogs.js delCard)
    { name: "card delete confirm", files: { ui: "src/web/ui/card-detail.tsx", proto: "prototype/components/dialogs.js" }, proto: async (p) => { await protoGo(p, "card-PAY-142"); await protoAction(p, "delCard"); },
      app: async (p) => { await cardDlg(p); await p.getByRole("button", { name: "Card actions" }).click(); await p.getByRole("menuitem", { name: "Delete" }).click(); await p.locator("dialog.cfdlg[open]").waitFor(); }, probes: [
      { id: "confirm", proto: ".scrim.top2 .modal", app: "dialog.cfdlg[open]", props: P("width") },
      { id: "confirm title", proto: ".scrim.top2 .modal b.t4", app: "dialog.cfdlg[open] .cft" },
      { id: "confirm text", proto: ".scrim.top2 .modal .sub", app: "dialog.cfdlg[open] .sub" },
      { id: "confirm cancel", proto: ".scrim.top2 .modal .btn:not(.pri)", app: "dialog.cfdlg[open] .cfacts .btn:not(.solid)", props: P("height") },
      { id: "confirm action", proto: ".scrim.top2 .modal .btn.pri", app: "dialog.cfdlg[open] .btn.solid", props: P("height") },
    ] },
  ];
  await dc.all(browser, s.owner, screens);
});
