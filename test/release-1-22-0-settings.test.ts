// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.0 Settings (SPEC §11m items 6, 9, 15): kumiban.com wording, Minimal notifications labels, Recent exports, skeletons.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onKumibanCom } from "../src/web/integration/urls.ts";

const src = (f: string) => readFileSync(new URL(`../src/web/ui/${f}`, import.meta.url), "utf8");

test("onKumibanCom: only kumiban.com and its subdomains", () => {
  const g = globalThis as { location?: { hostname: string } };
  const was = g.location;
  try {
    for (const [h, want] of [["kumiban.com", true], ["app.kumiban.com", true], ["KUMIBAN.COM", true], ["kumiban.example.org", false], ["notkumiban.com", false], ["localhost", false]] as const) {
      g.location = { hostname: h };
      assert.equal(onKumibanCom(), want, h);
    }
    delete g.location;
    assert.equal(onKumibanCom(), false, "no window: not hosted");
  } finally { if (was) g.location = was; }
});

test("GitHub and Slack on kumiban.com never show the self-hosting text", () => {
  const s = src("settings.tsx"), n = src("notify-settings.tsx");
  assert.match(s, /GitHub isn’t available on kumiban\.com yet<\/b><span className="t2 muted">Type repositories as owner\/name for now\./);
  assert.match(s, /Slack isn’t available on kumiban\.com yet<\/b><span className="t2 muted">Notifications come by email and in Kumiban for now\./);
  assert.match(n, /onKumibanCom\(\) \? <div className="npnoslack"><b>Slack isn’t available on kumiban\.com yet<\/b>/);
});

test("Minimal notifications: the labels and toasts say who it is for", () => {
  const d = src("data-privacy.tsx"), n = src("notify-settings.tsx");
  assert.match(d, /Minimal notifications for everyone<\/b>/);
  assert.match(d, /"Minimal notifications are on for everyone"/);
  assert.match(n, /Minimal notifications for me<\/b>/);
  assert.match(n, /"Minimal notifications are on for you"/);
  assert.doesNotMatch(d + n, /Minimal email content/);
});

test("Recent exports and the per-tab skeletons", () => {
  const d = src("data-privacy.tsx"), s = src("settings.tsx"), css = src("settings.css");
  assert.match(d, /<ul className="exlist"/);
  assert.match(d, /exrow\$\{exp \? " exp" : ""\}/);
  assert.match(d, /rows === null && !failed && <SettingsSkeleton shape="rows"/, "rows while loading; nothing claims empty before the data");
  assert.match(s, /<SettingsSkeleton shape="table" what="members" \/>/);
  assert.match(s, /<SettingsSkeleton shape="table" what="the audit log" boxed=\{false\} \/>/);
  assert.match(s, /<SettingsSkeleton shape="rows" what="webhooks" \/>/);
  assert.match(css, /\.sw\{box-shadow:inset 0 0 0 1px var\(--line-strong\)\}/);
});
