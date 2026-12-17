// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.1: the Agents page keeps its rows still. Sessions are listed live first, then idle, each in the order they
// started, so a refresh or a session switching between Working and Listening doesn't move rows; the board chips
// follow the workspace's board order; the session rows share one set of columns. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { agentBoards, splitSessions } from "../src/web/ui/lib/session-rows.ts";

const at = (m: number) => new Date(Date.parse("2026-12-17T10:00:00Z") + m * 60e3).toISOString();

test("agents 1.19.1: session rows keep their order across refreshes and Working/Listening flips", () => {
  const a = { id: "a", status: "working" as const, startedAt: at(0) }, b = { id: "b", status: "listening" as const, startedAt: at(5) };
  const c = { id: "c", status: "idle" as const, startedAt: at(1) }, d = { id: "d", status: "listening" as const, startedAt: at(9) };
  const e = { id: "e", status: "ended" as const, startedAt: at(2) }, f = { id: "f", status: "ended" as const, startedAt: at(-30) };
  const first = splitSessions([d, c, b, a, e, f]);
  assert.deepEqual(first.open.map((s) => s.id), ["a", "b", "d", "c"], "live by start time, then idle");
  assert.deepEqual(first.ended.map((s) => s.id), ["f", "e"]);
  // the next refresh: the server's order changed (last seen) and a and b swapped Working and Listening
  const next = splitSessions([b, { ...a, status: "listening" as const }, f, e, c, { ...d, status: "working" as const }]);
  assert.deepEqual(next.open.map((s) => s.id), ["a", "b", "d", "c"]);
  assert.deepEqual(next.ended.map((s) => s.id), ["f", "e"]);
});

test("agents 1.19.1: an agent's board chips follow the board order, whatever order its sessions come in", () => {
  const boards = [{ id: "B1", name: "One" }, { id: "B2", name: "Two" }, { id: "B3", name: "Three" }];
  assert.deepEqual(agentBoards(["B3", "B1", undefined, "B3", null], boards).map((b) => b.id), ["B1", "B3"]);
  assert.deepEqual(agentBoards(["B1", "B3"], boards).map((b) => b.id), ["B1", "B3"]);
  assert.deepEqual(agentBoards(["gone"], boards), []);
});

test("agents 1.19.1: session rows share one grid, so status, board, card and actions line up row to row", () => {
  const css = fs.readFileSync(new URL("../src/web/ui/agents.css", import.meta.url), "utf8");
  assert.match(css, /\.agss\{[^}]*display:grid;grid-template-columns:minmax\(max-content,1\.2fr\) minmax\(120px,1fr\) minmax\(140px,1\.2fr\) auto/);
  assert.match(css, /\.agss>li\{[^}]*grid-column:1\/-1;display:grid;grid-template-columns:subgrid/);
  const tsx = fs.readFileSync(new URL("../src/web/ui/agents.tsx", import.meta.url), "utf8");
  assert.match(tsx, /agentBoards\(\[a\.working\?\.boardId, \.\.\.a\.sessions\.map\(\(x\) => x\.boardId\)\], boards \?\? \[\]\)/);
});
