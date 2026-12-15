// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11g item 9: every non-image file gets a type tile; the type comes from the extension, then the MIME type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileExt, fileType } from "../src/web/ui/lib/file-type.ts";

test("fileType: by extension, as the prototype's FT table", () => {
  const cases: [string, string][] = [["shot.PNG", "image"], ["clip.mov", "video"], ["note.m4a", "audio"], ["spec.pdf", "pdf"], ["logs.tgz", "archive"],
    ["brief.docx", "doc"], ["q3.csv", "sheet"], ["deck.key", "slides"], ["mock.fig", "design"], ["fix.diff", "code"], ["app.tsx", "code"], ["README.md", "text"], ["blob.bin", "other"]];
  for (const [n, t] of cases) assert.equal(fileType(n), t, n);
});

test("fileType: falls back to the MIME type when the extension says nothing", () => {
  assert.equal(fileType("report", "application/pdf"), "pdf");
  assert.equal(fileType("export", "text/csv"), "sheet");
  assert.equal(fileType("patch", "text/x-diff"), "code");
  assert.equal(fileType("notes", "text/plain"), "text");
  assert.equal(fileType("thing", "application/octet-stream"), "other");
  // the extension wins over a generic MIME type
  assert.equal(fileType("plan.xlsx", "application/octet-stream"), "sheet");
});

test("fileExt: lower case, up to 8 characters, none for a bare name", () => {
  assert.equal(fileExt("A.Tar.GZ"), "gz");
  assert.equal(fileExt("Makefile"), "");
  assert.equal(fileExt("x.toolongext"), "");
});
