// SPDX-License-Identifier: FSL-1.1-MIT
// The description editor's toolbar (prototype mdApply, src/web/ui/lib/md-format.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mdFormat } from "../src/web/ui/lib/md-format.ts";

test("bold and italic insert a selected placeholder, or wrap the selection", () => {
  assert.deepEqual(mdFormat("ab", 1, 1, "bold"), { value: "a**bold text**b", start: 3, end: 12 });
  assert.deepEqual(mdFormat("ab", 1, 1, "ital"), { value: "a*italic text*b", start: 2, end: 13 });
  assert.equal(mdFormat("say hi", 4, 6, "bold").value, "say **hi**");
});

test("code uses a fence for a multi-line selection", () => {
  assert.equal(mdFormat("x", 0, 1, "code").value, "`x`");
  assert.equal(mdFormat("a\nb", 0, 3, "code").value, "```\na\nb\n```");
});

test("link selects the https:// part", () => {
  const r = mdFormat("", 0, 0, "link");
  assert.equal(r.value, "[link text](https://)");
  assert.equal(r.value.slice(r.start, r.end), "https://");
});

test("headings cycle # → ## → ### → off", () => {
  let v = "Title";
  for (const want of ["# Title", "## Title", "### Title", "Title"]) { v = mdFormat(v, 0, 0, "h").value; assert.equal(v, want); }
});

test("list buttons work on every selected line, toggle off, and convert between list types", () => {
  assert.equal(mdFormat("a\nb", 0, 3, "ul").value, "- a\n- b");
  assert.equal(mdFormat("- a\n- b", 0, 7, "ul").value, "a\nb");
  assert.equal(mdFormat("- a\n- b", 0, 7, "ol").value, "1. a\n2. b");
  assert.equal(mdFormat("1. a", 0, 4, "task").value, "- [ ] a");
  assert.equal(mdFormat("- [ ] a", 0, 7, "ul").value, "- a");
  assert.equal(mdFormat("> q", 0, 3, "quote").value, "q");
});

test("divider starts on its own line", () => {
  assert.equal(mdFormat("text", 4, 4, "hr").value, "text\n\n---\n");
});
