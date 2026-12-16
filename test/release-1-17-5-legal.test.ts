// SPDX-License-Identifier: FSL-1.1-MIT
// 1.17.5: the privacy page says deleted data leaves the database host's backups on the host's schedule,
// instead of only "at once". No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LEGAL } from "../src/web/ui/lib/legal.ts";

const SENTENCE = "Deletion happens at once in Kumiban. Copies in our database host’s backups are removed as those backups expire on the host’s regular schedule.";

test("legal 1.17.5: deletion mentions the host's backups, on the page and in the draft source", () => {
  const del = LEGAL.privacy.sections.find((s) => s.title === "Deleting and exporting")!.body[0]!;
  assert.ok(del.k === "p" && del.t.endsWith(SENTENCE));
  assert.ok(fs.readFileSync(new URL("../design/legal/privacy.md", import.meta.url), "utf8").includes(SENTENCE));
});
