// SPDX-License-Identifier: FSL-1.1-MIT
// Migration files have names that say what they do, and match drizzle's journal.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), "../drizzle");

test("every migration is NNNN_<name>.sql, listed in the journal in order", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
  const journal = JSON.parse(fs.readFileSync(path.join(DIR, "meta/_journal.json"), "utf8")) as { entries: { idx: number; tag: string }[] };
  assert.deepEqual(files.map((f) => f.replace(/\.sql$/, "")), journal.entries.map((e) => e.tag));
  files.forEach((f, i) => assert.match(f, new RegExp(`^${String(i).padStart(4, "0")}_[a-z][a-z0-9_]+\\.sql$`), f));
});
