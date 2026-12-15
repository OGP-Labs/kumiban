// SPDX-License-Identifier: FSL-1.1-MIT
// 1.10.1: SPEC.md's "Notification engine" table is the golden table (test/notification-table.ts), as written by
// npm run docs:notifications. A changed case without a regenerated SPEC fails here. No database.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { GOLDEN, renderSpecTable, withSpecTable } from "./notification-table.ts";

const spec = fs.readFileSync(new URL("../SPEC.md", import.meta.url), "utf8");

test("SPEC.md's notification table matches the golden table (run npm run docs:notifications)", () => {
  assert.equal(withSpecTable(spec), spec);
});

test("the SPEC table has one row per golden case, and no sample names", () => {
  const table = renderSpecTable();
  assert.equal(table.split("\n").length, Object.keys(GOLDEN).length + 2);
  assert.doesNotMatch(table, /Ana|Marek|Claude Code|Codex|Northwind|northwind|PAY-/);
});
