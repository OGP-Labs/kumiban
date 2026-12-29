// SPDX-License-Identifier: FSL-1.1-MIT
// 1.26.0: the design update 2026-12-29 (SPEC §11o) port: cost per card helpers, push settings, the badge, dialogs, memory
// wording, the invite row, refused secrets and Connect Claude Code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { addSums, byAgent, costCell, costLabel, fmtTok, fmtUsd, monthRange, noUsageLine, sumAll } from "../src/web/ui/lib/usage-view.ts";
import type { CardUsageSession, UsageSums } from "../src/web/integration/types.ts";
import { SERVICE_WORKER } from "../src/server/offline.ts";

const src = (p: string) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const S = (o: Partial<UsageSums> = {}): UsageSums => ({ input_tokens: 0, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0, tool_calls: 0, subagents: 0, sessions: 1, models: [], estimated_cost_usd: 0, cost_complete: true, ...o });
const sess = (agent: string, o: Partial<UsageSums>): CardUsageSession => ({ ...S(o), session: null, agent: { id: agent, name: agent.toUpperCase() }, effort: null, first_report_at: "2026-12-29T00:00:00Z", last_report_at: "2026-12-29T00:00:00Z" });

test("cost per card: number formats as the prototype", () => {
  assert.equal(fmtTok(950), "950");
  assert.equal(fmtTok(184_000), "184k");
  assert.equal(fmtTok(2_400_000), "2.4M");
  assert.equal(fmtTok(24_000_000), "24M");
  assert.equal(fmtUsd(4.2), "$4.20");
  assert.equal(fmtUsd(1234.4), "$1,234");
});

test("cost per card: the cost cell, with and without a list price", () => {
  assert.deepEqual(costCell({ estimated_cost_usd: 4.2, cost_complete: true }), { kind: "cost", text: "≈ $4.20", partial: false });
  assert.deepEqual(costCell({ estimated_cost_usd: 4.2, cost_complete: false }), { kind: "cost", text: "≈ $4.20", partial: true });
  assert.deepEqual(costCell({ estimated_cost_usd: null, cost_complete: false }), { kind: "none" });
  assert.equal(costLabel({ cost_complete: false }), "estimated, incomplete");
});

test("cost per card: a card's sessions become one row per agent; null costs stay null", () => {
  const rows = byAgent([sess("a", { input_tokens: 10, tool_calls: 2, models: ["m1"], estimated_cost_usd: 1 }), sess("b", { estimated_cost_usd: null, cost_complete: false, models: ["x"] }), sess("a", { input_tokens: 5, subagents: 1, models: ["m2"], estimated_cost_usd: 0.5 })]);
  assert.deepEqual(rows.map((r) => r.agent.id), ["a", "b"]);
  assert.equal(rows[0]!.sums.input_tokens, 15);
  assert.equal(rows[0]!.sums.sessions, 2);
  assert.equal(rows[0]!.sums.subagents, 1);
  assert.deepEqual(rows[0]!.sums.models, ["m1", "m2"]);
  assert.equal(rows[0]!.sums.estimated_cost_usd, 1.5);
  assert.equal(rows[1]!.sums.estimated_cost_usd, null);
  assert.equal(rows[1]!.sums.cost_complete, false);
  assert.equal(sumAll([]).estimated_cost_usd, null);
  assert.equal(addSums(S({ estimated_cost_usd: null }), S({ estimated_cost_usd: 2 })).estimated_cost_usd, 2);
});

test("cost per card: This month and the agents that never sent usage", () => {
  assert.deepEqual(monthRange(new Date("2026-12-29T15:00:00Z")), { from: "2026-12-01", to: "2026-12-29" });
  assert.equal(noUsageLine([]), "");
  assert.equal(noUsageLine(["Cursor"]), "Cursor hasn’t sent usage; its cards show no cost.");
  assert.equal(noUsageLine(["Cursor", "Codex"]), "Cursor, Codex haven’t sent usage; their cards show no cost.");
});

test("cost per card: members see only what the usage API answers (no other-agents line), no Time in Working column", () => {
  const ui = src("web/ui/usage.tsx").replace(/^\s*\/\/.*$/gm, ""); // code, not its comments
  assert.doesNotMatch(ui, /other agent/i);
  assert.doesNotMatch(ui, /In Working|Time in Working/);
  assert.doesNotMatch(src("web/ui/lib/usage-view.ts").replace(/^\s*\/\/.*$/gm, ""), /in Working/i, "the Free line promises nothing the tab doesn't show");
  assert.match(src("web/integration/usage.ts"), /\/cards\/\$\{cardId\}\/usage/);
});

test("push: the badge is served and set on every notification", () => {
  assert.match(SERVICE_WORKER, /badge: "\/icons\/badge-96\.png"/);
  assert.match(src("server/web.ts"), /"icons\/badge-96\.png": "image\/png"/);
  assert.deepEqual(fs.readFileSync(new URL("../design/landing-page/icons/badge-96.png", import.meta.url)), fs.readFileSync(new URL("../design/brand/png/badge-96.png", import.meta.url)));
});

test("push settings: the temporary control is gone; the Push column waits for a device", () => {
  const ui = src("web/ui/notify-settings.tsx");
  assert.doesNotMatch(ui, /TEMPORARY/);
  for (const s of ["Turn on push on this device", "Waiting for your browser…", "Choose Allow in the prompt.", "Turn off on this device", "Check again", "Your devices", "Send a test push", "Turn push on for a device first", "Stopped after 5 failed pushes. Turn push on again on that device to bring it back.", "This browser can’t show push notifications. Use the installed app, or Chrome, Edge, Firefox or Safari."]) assert.ok(ui.includes(s), s);
});

test("memory wording, refused secrets, the invite row and Connect Claude Code", () => {
  assert.ok(src("web/ui/memory.tsx").includes("On: connected agents have it now"));
  assert.ok(src("web/ui/memory.tsx").includes("Agents with an open session are told the moment one is added, changed or turned off, and re-read memory; new sessions get it when they start."));
  for (const f of ["web/ui/card-detail.tsx", "web/ui/chat.tsx", "web/ui/memory-form.tsx"]) assert.match(src(f), /<SecretErr /, f);
  assert.match(src("web/ui/components/toasts.tsx"), /e\.code === "secret_detected" \? e\.message : null/);
  assert.match(src("web/ui/settings.tsx"), /className="btn pri invbtn"/);
  const ag = src("web/ui/agents.tsx");
  for (const s of ["With the plugin", "Direct entry", "Another workspace", "Enable auto-update", "claude mcp remove --scope user kumiban", "\"enabledPlugins\": { \"kumiban@kumiban\": false }", "Each way ends the same: your agent opens a browser to sign in."]) assert.ok(ag.includes(s), s);
  const nb = src("web/ui/boards.tsx");
  assert.match(nb, /mfit\$\{fit\.scrolls \? " mscroll" : ""\}/);
  assert.match(nb, /className="t1 muted mhint">⌘\/Ctrl\+Enter creates it/);
});
