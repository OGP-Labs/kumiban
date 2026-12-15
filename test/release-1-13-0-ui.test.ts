// SPDX-License-Identifier: FSL-1.1-MIT
// 1.13.0 (SPEC §11i): the app's screens follow the design. Source checks for what has no server behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

test("item 6: Settings is titled Settings, with Your account and the workspace's group; Notifications is its own tab", () => {
  const s = read("src/web/ui/settings.tsx");
  assert.ok(s.includes('title="Settings"'));
  assert.ok(!s.includes("Settings · ${ws.name}"));
  assert.ok(s.includes('id="sg-me">Your account<') && s.includes('id="sg-ws"'));
  assert.ok(s.includes('["notifications", "Notifications"]'));
  assert.ok(!/<NotificationSettings[^>]*zone=\{zone\}/.test(s), "not inside Account any more");
  const shell = read("src/web/ui/shell.tsx");
  assert.ok(shell.includes('setSettings("notifications")'), "the old ?settings=notifications links land on the tab");
});

test("item 6: no copy says Account › Notifications any more", () => {
  const files = [...walk("src"), ...walk("docs"), ...walk("design/slack"), ...walk("design/emails")].filter((f) => /\.(ts|tsx|css|md|json|html)$/.test(f));
  const hits = files.filter((f) => readFileSync(f, "utf8").includes("Account › Notifications"));
  assert.deepEqual(hits, []);
});

test("item 7: Kumiban for Slack is a public page; Add to Slack signs in first, then installs or points to your own DMs", () => {
  const app = read("src/web/integration/app.tsx");
  assert.ok(app.includes('<Route path="/integrations/slack" element={<SlackApp />} />'));
  assert.ok(app.includes('nav(`/signin?next=${encodeURIComponent("/integrations/slack?add=1")}`)'), "signed out: sign in, then carry on");
  assert.ok(app.includes("loadSlackInstallUrl"), "an owner or admin starts the existing workspace install");
  assert.ok(app.includes("?settings=notifications&from=slack-app"), "anyone else: their own DMs");
  const sys = read("src/web/ui/system.tsx");
  assert.ok(sys.includes('className="slkfeat"') && sys.includes("slkadd") && sys.includes("Kumiban for Slack"));
  const set = read("src/web/ui/settings.tsx");
  assert.ok(set.includes("Private boards never post, so they aren’t listed.") && set.includes("Public channels. Kumiban joins the one you pick to post there."));
  assert.ok(read("design/landing-page/index.html").includes('<a href="/integrations/slack"'), "the landing footer links it");
});

test("item 8: notification rows in four groups with every server event, each a tbody with a .npgrp heading row", async () => {
  const s = read("src/web/ui/notify-settings.tsx");
  const groups = [...s.matchAll(/\["(Decisions|Conversations|Cards|Agents)", \[/g)].map((m) => m[1]);
  assert.deepEqual(groups, ["Decisions", "Conversations", "Cards", "Agents"]);
  const { EVENTS } = await import("../src/server/notify/prefs.ts");
  for (const ev of EVENTS) assert.ok(s.includes(`["${ev}", "`), `row for ${ev}`);
  assert.ok(s.includes('<tr className="npgrp"><th scope="rowgroup"'));
});
