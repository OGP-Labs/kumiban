// SPDX-License-Identifier: FSL-1.1-MIT
// Measured design check, chat (docs/design-check.md): panel, conversation list, bubbles and composer, the prototype
// against the app by computed style. Report-only unless DESIGN_CHECK_STRICT=1.
import { test } from "@playwright/test";
import { appGo, designCheck, protoGo, protoKb, seed } from "./design-check.ts";
import type { Screen } from "./design-check.ts";
import { DEFAULT_PROPS } from "./design-check-core.ts";
import type { Group } from "./design-check-core.ts";

const P = (...g: Group[]): Group[] => [...DEFAULT_PROPS, ...g];
const dc = designCheck("chat");
test.describe.configure({ mode: "serial", retries: 0 });
test.use({ actionTimeout: 10e3, navigationTimeout: 30e3 });

test("design check: chat", async ({ browser }) => {
  test.setTimeout(600e3);
  const s = await seed(browser);
  const screens: Screen[] = [
    { name: "conversation list", files: { ui: "src/web/ui/chat.tsx", proto: "prototype/screens/chat.js" }, proto: async (p) => { await protoGo(p, "home"); await protoKb(p, "k.ui.chatOpen=true;k.ui.dmOpen=false;k.render()"); },
      app: (p) => appGo(p, "/app/chat", ".chatp .crow"), probes: [
      { id: "chat panel", proto: ".chatpanel", app: ".chatp", props: P("width") },
      { id: "panel header", proto: ".cphead", app: ".cphead", props: P("height") },
      { id: "panel title", proto: ".cphead h1", app: ".cphead h1" },
      { id: "conversation row", proto: ".crow:not(.on)", app: ".crow:not(.on):not(.active)", props: P("height"), note: "a row that isn't the open conversation" },
      { id: "conversation avatar", proto: ".crow .ag", app: ".crow .av", props: P("width", "height").filter((g) => g !== "background-color") },
    ] },
    { name: "conversation", files: { ui: "src/web/ui/chat.tsx", proto: "prototype/screens/chat.js" }, proto: async (p) => { await protoGo(p, "home"); await protoKb(p, "k.act.dm('cc')"); await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); },
      app: (p) => appGo(p, `/app/chat/${s.agent}`, ".chatp .mrow"), probes: [
      { id: "chat header", proto: ".chead", app: ".chead", props: P("height") },
      { id: "chat header name", proto: ".chead b", app: ".chead b" },
      { id: "chat header status", proto: ".chead .t1", app: ".chead .chstat" },
      { id: "messages", proto: ".msgs2", app: ".msgs2" },
      { id: "message column", proto: ".msgs2 .cin", app: ".msgs2 .cin" },
      { id: "message row", proto: ".mrow", app: ".mrow" },
      { id: "agent bubble", proto: ".mrow:not(.me) .bb", app: ".mrow:not(.me) .bb" },
      { id: "my bubble", proto: ".mrow.me .bb", app: ".mrow.me .bb" },
      { id: "message column", proto: ".mrow .mcol", app: ".mrow .mcol" },
      { id: "message avatar", proto: ".mrow .avslot > *", app: ".mrow .avslot > *", props: P("width", "height").filter((g) => g !== "background-color") },
      { id: "composer", proto: ".composer", app: ".composer" },
      { id: "composer box", proto: ".cbox", app: ".cbox", props: P("height") },
      { id: "composer field", proto: ".cbox textarea", app: ".cbox textarea" },
      { id: "send button", proto: ".cbox .send", app: ".cbox .send", props: P("width", "height") },
      { id: "attach button", proto: ".cbox .attach", app: ".cbox .attach", props: P("width", "height") },
    ] },
    // 1.3.2: files dragged over the chat (prototype .detail.chat.dropping .dropzone)
    { name: "drop zone", files: { ui: "src/web/ui/chat.tsx", proto: "prototype/screens/chat.js" }, proto: async (p) => { await protoGo(p, "home"); await protoKb(p, "k.act.dm('cc')"); await p.evaluate(() => document.querySelector(".detail.chat")?.classList.add("dropping")); },
      app: async (p) => { await appGo(p, `/app/chat/${s.agent}`, ".chatp .mrow"); await p.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(["x"], "notes.txt", { type: "text/plain" })); document.querySelector(".chatp .msgs2")?.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true })); }); await p.locator(".chatp .dropzone.on").waitFor(); }, probes: [
      { id: "drop zone", proto: ".detail.chat .dropzone", app: ".chatp .dropzone", props: P("inset"), inset: { proto: ".detail.chat", app: ".chatp" } },
    ] },
  ];
  await dc.all(browser, s.owner, screens);
});
