// SPDX-License-Identifier: FSL-1.1-MIT
// Measured design check, settings (docs/design-check.md): the dialog's layout, section menu, form rows and buttons, the
// prototype against the app by computed style. Report-only unless DESIGN_CHECK_STRICT=1.
import { test } from "@playwright/test";
import { appGo, designCheck, protoAction, protoGo, protoKb, seed } from "./design-check.ts";
import type { Screen } from "./design-check.ts";
import { DEFAULT_PROPS } from "./design-check-core.ts";
import type { Group } from "./design-check-core.ts";

const P = (...g: Group[]): Group[] => [...DEFAULT_PROPS, ...g];
const dc = designCheck("settings");
test.describe.configure({ mode: "serial", retries: 0 });
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });

test("design check: settings", async ({ browser }) => {
  test.setTimeout(600e3);
  const s = await seed(browser);
  const screens: Screen[] = [
    // billing off, as in the app: the prototype's self-hosted switch (as the fidelity spec does)
    { name: "account settings", files: { ui: "src/web/ui/settings.tsx", proto: "prototype/screens/settings.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "devHost", "self"); await protoAction(p, "settings", "account"); },
      app: (p) => appGo(p, "/app?settings=account", "dialog[open].setdlg .pane"), probes: [
      { id: "settings dialog", proto: ".modal.md", app: "dialog.setdlg", props: P("width") },
      { id: "dialog header", proto: ".modal.md .mh", app: ".setdlg .dlgh", props: P("height") },
      { id: "dialog title", proto: ".modal.md .mh b", app: ".setdlg .dlgh h2" },
      { id: "section menu", proto: ".set nav", app: ".set nav", props: P("width") },
      { id: "section menu item (current)", proto: ".set nav .nav.on", app: ".set nav .nav.active", props: P("height") },
      { id: "section menu item", proto: ".set nav .nav:not(.on)", app: ".set nav .nav:not(.active)", props: P("height") },
      { id: "pane", proto: ".set .pane", app: ".set .pane" },
      { id: "pane heading", proto: ".pane h2", app: ".pane h2" },
      { id: "box", proto: ".pane .box", app: ".pane .box" },
      { id: "box title", proto: ".pane .box b.t2", app: ".pane .box h3.bt" },
      { id: "field label", proto: ".pane label.f", app: ".pane .f" },
      { id: "text input", proto: ".pane input.in", app: ".pane input.in", props: P("height") },
      { id: "button", proto: ".pane .box .btn:not(.sm)", app: ".pane .box .btn:not(.sm)", props: P("height") },
      { id: "small button", proto: ".pane .btn.sm:not(.pri)", app: ".pane .btn.sm:not(.pri)", props: P("height") },
      { id: "theme tile", proto: ".thgrid .thsw", app: ".thgrid .thsw", props: P("height") },
      { id: "theme tile title", proto: ".thgrid .thsw b", app: ".thgrid .thsw b" },
      { id: "helper text", proto: ".pane .t1.muted", app: ".pane .t1.muted" },
      { id: "checkbox row", proto: ".dprow", app: ".dprow" },
      { id: "table header cell", proto: ".nptbl th", app: ".nptbl th" },
      { id: "name form Save", proto: "form[data-f=acctName] .btn.pri", app: ".pane .acctname .btn.pri", props: P("height") },
      { id: "email box address", proto: "form[data-f=acctEmail] .t2.muted", app: "section[aria-labelledby=s-email] .t2.muted" },
      { id: "Change email button", proto: "form[data-f=acctEmail] .btn.sm", app: "section[aria-labelledby=s-email] .btn.sm", props: P("height") },
      { id: "reset link", proto: "form[data-f=changePw] .lnk2", app: "section[aria-labelledby=s-pw] .lnk2" },
    ] },
    // SPEC §11g item 16: Settings › GitHub on a server without the GitHub App (the e2e server has none)
    { name: "github not set up", files: { ui: "src/web/ui/settings.tsx", proto: "prototype/screens/settings.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "devHost", "self"); await protoAction(p, "settings", "github"); await protoKb(p, "k.ui.ghServer=false;k.render()"); },
      app: (p) => appGo(p, "/app?settings=github", "dialog[open].setdlg .ghnone"), probes: [
      { id: "GitHub heading", proto: ".pane h2", app: ".pane h2" },
      { id: "GitHub intro", proto: ".pane h2 + p", app: ".pane .ph-row + p" },
      { id: "not set up box", proto: ".pane .box", app: ".pane .ghnone" },
      { id: "not set up title", proto: ".pane .box b.t2", app: ".pane .ghnone b.t2" },
      { id: "not set up text", proto: ".pane .box .t2.muted", app: ".pane .ghnone .t2.muted" },
    ] },
    // 1.5.1: every Settings confirm is the shared alert confirm (prototype confirmModal); here Sign out everywhere else
    // in the app against the prototype's Delete account confirm (the prototype's own Sign out has no confirm)
    { name: "settings confirm", files: { ui: "src/web/ui/settings.tsx", proto: "prototype/components/dialogs.js" }, proto: async (p) => { await protoGo(p, "home"); await protoAction(p, "devHost", "self"); await protoAction(p, "settings", "account"); await protoAction(p, "delAccount"); },
      app: async (p) => { await appGo(p, "/app?settings=account", "dialog[open].setdlg .pane"); await p.getByRole("button", { name: "Sign out everywhere else" }).click(); await p.locator("dialog.cfdlg[open]").waitFor(); }, probes: [
      { id: "confirm", proto: ".scrim.top2 .modal", app: "dialog.cfdlg[open]", props: P("width") },
      { id: "confirm title", proto: ".scrim.top2 .modal b.t4", app: "dialog.cfdlg[open] .cft" },
      { id: "confirm text", proto: ".scrim.top2 .modal .sub", app: "dialog.cfdlg[open] .sub" },
      { id: "confirm cancel", proto: ".scrim.top2 .modal .btn:not(.pri)", app: "dialog.cfdlg[open] .cfacts .btn:not(.solid)", props: P("height") },
      { id: "confirm action", proto: ".scrim.top2 .modal .btn.pri", app: "dialog.cfdlg[open] .btn.solid", props: P("height") },
    ] },
  ];
  await dc.all(browser, s.owner, screens);
});
