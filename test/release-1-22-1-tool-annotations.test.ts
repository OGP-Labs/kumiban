// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.1: MCP tool annotations. Every tool has a title and hints, no entry is stale, titles are unique, and the
// read-only set is exactly the tools that only read (get_, list_, read_).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOLS, TOOL_META, toolAnnotations } from "../src/server/agents/core.ts";

test("every tool has a TOOL_META entry and no entry is stale", () => {
  const names = TOOLS.map((t) => t.name);
  for (const n of names) assert.ok(TOOL_META[n], `${n} has no title or hints`);
  for (const n of Object.keys(TOOL_META)) assert.ok(names.includes(n), `TOOL_META.${n} names no tool`);
});

test("titles are short, unique and in sentence case", () => {
  const titles = TOOLS.map((t) => toolAnnotations(t.name).title);
  assert.equal(new Set(titles).size, titles.length);
  for (const s of titles) {
    assert.ok(s.length > 0 && s.length <= 40, s);
    assert.match(s, /^[A-Z][^A-Z]*$/, `${s}: sentence case`);
  }
});

test("read-only hint marks exactly the tools that only read", () => {
  const readers = TOOLS.map((t) => t.name).filter((n) => /^(get|list|read)_/.test(n)).sort();
  const ro = TOOLS.map((t) => t.name).filter((n) => toolAnnotations(n).readOnlyHint).sort();
  assert.deepEqual(ro, readers);
});

test("deleting, archiving and overwriting tools are marked destructive", () => {
  for (const n of ["delete_comment", "delete_attachment", "archive_list", "update_card", "update_comment", "update_board"]) {
    assert.equal((toolAnnotations(n) as { destructiveHint?: boolean }).destructiveHint, true, n);
  }
  for (const n of ["create_card", "add_comment", "send_message", "ask_person"]) {
    assert.equal((toolAnnotations(n) as { destructiveHint?: boolean }).destructiveHint, false, n);
  }
  assert.equal(toolAnnotations("upload_file").openWorldHint, true);
});
