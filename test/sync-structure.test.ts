// SPDX-License-Identifier: FSL-1.1-MIT
// 1.6.0: one source of truth for shared state. The web and the routes never work a status out themselves:
// session statuses come from src/shared/session-status.ts (the web recomputes with restatus / restatusAgent), and a
// route reads a session's status only through sessionNow (src/server/sessions.ts), never from process memory or an
// agent's last_seen_at. Static checks on the source, no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const WEB_RULES: [RegExp, string][] = [
  [/\b(?:sessionStatus|sessionState|sessionChecks|isOnline)\s*\(/, "computes a session status itself (use restatus / restatusAgent from src/shared/session-status.ts)"],
  [/\b(?:LIVE_MS|WORK_MS|LISTEN_MS|ENDED_MS|PUSH_STREAM_MS|liveMs)\b/, "uses a status time window (the rules live in src/shared/session-status.ts)"],
  [/(?:Date\.now\(\)|\bnow\b)\s*-\s*[^;\n]*\blastSeenAt\b|\blastSeenAt\b[^;\n]*[<>]=?\s*(?:Date\.now\(\)|\d)/, "decides online or working from lastSeenAt"],
];
const ROUTE_RULES: [RegExp, string][] = [
  [/\b(?:sessionStatus|sessionChecks|isOnline)\s*\(/, "reads a session status without sessionNow (src/server/sessions.ts)"],
  [/\bstreams\s*\.\s*get\s*\(/, "reads the per-process stream count (open streams come from stream_seen_at)"],
];
export function violations(file: string, src: string): string[] {
  const code = strip(src), rules = file.startsWith("src/web/") ? WEB_RULES : file.startsWith("src/server/routes/") ? ROUTE_RULES : [];
  return rules.filter(([re]) => re.test(code)).map(([, why]) => `${file} ${why}`);
}

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : /\.tsx?$/.test(e.name) ? [p] : [];
});
const rel = (p: string) => path.relative(root, p).split(path.sep).join("/");

test("the check catches each broken rule", () => {
  assert.equal(violations("src/web/ui/agents.tsx", `const on = Date.now() - Date.parse(a.lastSeenAt) < 300000;`).length, 1);
  assert.equal(violations("src/web/ui/chat.tsx", `const st = sessionStatus(s, now, 5);`).length, 1);
  assert.equal(violations("src/web/ui/board.tsx", `if (quiet < LIVE_MS) live = true;`).length, 1);
  assert.equal(violations("src/server/routes/agents.ts", `online: isOnline(a.lastSeenAt, streams.get(a.id) ?? 0, now)`).length, 2);
  assert.equal(violations("src/server/routes/decisions.ts", `status: sessionStatus(os, d.now())`).length, 1);
  assert.deepEqual(violations("src/server/routes/chat.ts", `const x = sessionNow(s, now, a.listenEvery); // not sessionStatus(s)`), []);
  assert.deepEqual(violations("src/web/ui/agents.tsx", `const top = agentTop(a.sessions); const s2 = restatus(s, now);`), []);
});

test("src/web and the routes never compute shared states themselves", () => {
  const files = [...walk(path.join(root, "src", "web")), ...walk(path.join(root, "src", "server", "routes"))];
  assert.ok(files.length > 40);
  assert.deepEqual(files.flatMap((f) => violations(rel(f), fs.readFileSync(f, "utf8"))), []);
});
