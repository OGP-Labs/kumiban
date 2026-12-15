// SPDX-License-Identifier: FSL-1.1-MIT
// Workspace short names (1.3.0): the rules, names made from a workspace's name, in-app paths and sent links.
// Pure: no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { freeWsSlug, isWsSlug, wsSlugFrom, wsSlugProblem } from "../src/shared/ws-slug.ts";
import { boardLink, cardLink, chatLink, decisionLink, wsLink } from "../src/server/addresses.ts";
import { fromApp, setOpenWs, splitWsPath, wsBase, wsPath } from "../src/web/integration/ws-path.ts";

test("short name rules: lowercase letters, digits and dashes, 2–32 characters, no reserved words", () => {
  for (const ok of ["ac", "acme", "acme-design", "a1", "0-9", "x".repeat(32), "api", "app", "login", "mcp", "ws"]) assert.ok(isWsSlug(ok), ok);
  for (const bad of ["", "a", "x".repeat(33), "Acme", "acme_design", "-acme", "acme-", "ac--me", "ac me", "äcme", "acme/x", "acme.io"]) assert.ok(!isWsSlug(bad), bad);
  // SPEC §11f item 13: the exact error copy
  assert.equal(wsSlugProblem("a"), "At least 2 characters.");
  assert.equal(wsSlugProblem("x".repeat(33)), "At most 32 characters.");
  for (const bad of ["Acme", "acme_design", "-acme", "acme-", "ac--me", "ac me"]) assert.equal(wsSlugProblem(bad), "Lowercase letters, digits and dashes only.", bad);
  assert.equal(wsSlugProblem("acme-design"), null);
});

test("short name from a workspace name", () => {
  assert.equal(wsSlugFrom("Acme Labs"), "acme-labs");
  assert.equal(wsSlugFrom("  Café  Crème!! "), "cafe-creme");
  assert.equal(wsSlugFrom("X"), "x-ws");
  assert.equal(wsSlugFrom("???"), "workspace");
  assert.equal(wsSlugFrom("日本"), "workspace");
  const long = wsSlugFrom("A very long workspace name that goes on and on");
  assert.ok(long.length <= 28 && isWsSlug(long), long);
  for (const n of ["Acme Labs", "  Café  Crème!! ", "X", "???", "a - b", "The  -- Team"]) assert.ok(isWsSlug(wsSlugFrom(n)), n);
});

test("backfill and creation: numbered on a clash, never reusing a name", () => {
  const used = new Set<string>();
  const out = ["Acme", "acme", "ACME!", "Acme 2", "Acme"].map((n) => { const s = freeWsSlug(wsSlugFrom(n), (x) => used.has(x)); used.add(s); return s; });
  assert.deepEqual(out, ["acme", "acme-2", "acme-3", "acme-2-2", "acme-4"]);
  assert.equal(new Set(out).size, out.length);
});

test("links Kumiban sends name the workspace by short name", () => {
  const app = "https://k.test";
  assert.equal(wsLink(app, "acme"), "https://k.test/w/acme");
  assert.equal(wsLink(app, "acme", "/chat"), "https://k.test/w/acme/chat");
  assert.equal(decisionLink(app, "acme", { number: 16 }), "https://k.test/w/acme/decisions/D-16");
  assert.equal(decisionLink(app, "acme", { number: null }), "https://k.test/w/acme/decisions", "1.3.2: never a uuid");
  assert.equal(boardLink(app, "acme", { prefix: "pay", name: "Payments v2" }), "https://k.test/w/acme/b/PAY/payments-v2");
  assert.equal(chatLink(app, "acme", "claude-code-ana"), "https://k.test/w/acme/chat/claude-code-ana");
  assert.equal(chatLink(app, "acme"), "https://k.test/w/acme/chat");
  assert.equal(cardLink(app, "acme", { prefix: "pay", name: "Payments v2" }, 12), "https://k.test/w/acme/b/PAY/payments-v2?card=PAY-12");
});

test("in-app paths: /w/<ws>/…, and old /app/… addresses mapped onto them", () => {
  setOpenWs("");
  assert.equal(wsBase(), "/app", "no workspace open yet: /app, which redirects");
  setOpenWs("acme");
  assert.equal(wsPath(), "/w/acme");
  assert.equal(wsPath("decisions/D-16"), "/w/acme/decisions/D-16");
  assert.equal(wsPath("/agents/memory"), "/w/acme/agents/memory");
  assert.equal(wsPath("?settings=account"), "/w/acme?settings=account");
  assert.equal(wsPath("chat", { slug: "other" }), "/w/other/chat");
  assert.equal(wsPath("", "other"), "/w/other");
  assert.equal(fromApp("/app", "acme"), "/w/acme");
  assert.equal(fromApp("/app/", "acme"), "/w/acme");
  assert.equal(fromApp("/app/b/PAY/payments", "acme"), "/w/acme/b/PAY/payments");
  assert.equal(fromApp("/app/agents/memory", "0b7c6f8e-0000-4000-8000-000000000000"), "/w/0b7c6f8e-0000-4000-8000-000000000000/agents/memory");
  assert.deepEqual(splitWsPath("/w/acme/decisions/D-1"), { ws: "acme", rest: "/decisions/D-1" });
  assert.deepEqual(splitWsPath("/w/acme"), { ws: "acme", rest: "" });
  assert.equal(splitWsPath("/app/decisions"), null);
  setOpenWs("");
});
