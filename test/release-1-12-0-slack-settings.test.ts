// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: Settings › Slack, built ahead of the §11i design update from the GitHub and Webhooks tabs' parts.
// Like the other settings tests, these read the source: the tab shows for owners and admins only (the server refuses
// the rest, test/release-1-12-0-slack-channels.test.ts), each state is there, Slack's text is never HTML, and the data
// calls live in integration/ with the API's exact paths.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const src = read("src/web/ui/settings.tsx");
const section = src.slice(src.indexOf("function SlackSection("), src.indexOf("// Settings › Webhooks (owner and admins"));

test("the Slack tab sits in the workspace group next to Webhooks and GitHub, for owners and admins only", () => {
  const tabs = /const tabs: \[Tab, string\]\[\] = (.*);/.exec(src)![1]!;
  // 1.13.0 (SPEC §11i item 6): guests see Your account only (Account and Notifications)
  assert.match(tabs, /\[\["account", "Account"\], \["notifications", "Notifications"\], \.\.\.\(guest \? \[\] :/, "guests see Your account only");
  assert.match(tabs, /\.\.\.\(staff \? \[\["webhooks", "Webhooks"\], \["github", "GitHub"\], \["slack", "Slack"\], \["audit", "Audit log"\]\]/, "only staff (owner, admin) get it");
  assert.match(src, /const guest = ws\.role === "guest", staff = isStaff\(ws\.role\);/);
  assert.match(src, /\{cur === "slack" && <SlackSection ws=\{ws\} ask=\{setConfirm\} onNotifications=\{\(\) => onTab\("notifications"\)\} \/>\}/);
  assert.match(src, /export type Tab = [^;]*"slack"/);
});

test("states: loading, load error, not set up, not connected, connected with a confirmed Disconnect, empty, broken", () => {
  assert.match(section, /if \(failed && !d\) return <LoadError kind="settings"/);
  assert.match(section, /if \(!d\) return <Pending kind="settings" \/>/);
  assert.match(section, /Slack isn’t set up on this server/);
  assert.match(section, /<b>Not connected<\/b>/);
  assert.match(section, />Connect Slack<\/button>/);
  assert.match(section, /Waiting for Slack…/);
  assert.match(section, /ask\(\{ title: "Disconnect Slack\?"/, "Disconnect asks first");
  assert.match(section, /Connected\{c\.by \? ` by \$\{c\.by\}` : ""\}/, "who connected it");
  assert.match(section, /<b>No channels yet<\/b>/);
  // a broken mapping: the deeper red with an icon and Slack's reason, as text
  assert.match(section, /className="ghrefused"><Icon n="warn" size=\{13\} \/><span>\{m\.brokenReason/);
  assert.match(section, /m\.brokenAt \? "c-bad" : "c-ok"/);
  assert.match(section, /"All boards"/);
  assert.match(section, /EVENT_LABEL\[e\] \?\? e/, "the webhook event names");
  assert.match(section, /title: "Delete this channel\?"/);
  assert.doesNotMatch(section, /dangerouslySetInnerHTML|innerHTML/, "Slack and user text never as HTML");
  // only existing parts: no new class names beyond the GitHub and Webhooks tabs' ones
  const classes = new Set([...section.matchAll(/className="([^"]+)"/g)].flatMap((m) => m[1]!.split(/\s+/)));
  const before = src.replace(section, "");
  for (const c of classes) assert.ok(new RegExp(`\\b${c}\\b`).test(before) || c === "sr", `class ${c} is used elsewhere in Settings already`);
});

test("keyboard and labels: real buttons and a form, labelled selects, a fieldset of checkboxes, alerts announced", () => {
  assert.match(section, /<form className="stack hookadd"[^>]*onSubmit=/);
  assert.match(section, /<Select label="Board"/);
  assert.match(section, /<Select label="Channel"/);
  assert.match(section, /<legend[^>]*>Post these events<\/legend>/);
  assert.match(section, /aria-label="Back to Slack"/);
  assert.match(section, /role="alert"/);
  assert.match(section, /aria-labelledby="sl-channels"/);
});

test("data calls live in integration/ with the API's paths; the shell opens the tab when Slack sends people back", () => {
  const data = read("src/web/integration/settings.ts");
  for (const p of ["/workspaces/${ws}/slack`", "/workspaces/${ws}/slack/install`", "/workspaces/${ws}/slack/channels", "/workspaces/${ws}/slack/mappings`", "/workspaces/${ws}/slack/mappings/${map}`"]) assert.ok(data.includes(p), p);
  assert.match(read("src/web/integration/types.ts"), /export interface SlackSettings/);
  assert.doesNotMatch(section, /fetch\(|integration\/api/);
  const shell = read("src/web/ui/shell.tsx");
  assert.match(shell, /if \(q\.get\("settings"\) !== "slack"\) return;/);
  assert.match(shell, /setSettings\("slack"\)/);
});
