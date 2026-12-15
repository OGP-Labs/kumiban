// SPDX-License-Identifier: FSL-1.1-MIT
// The license check's classifier (scripts/check-licenses.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, checkLock } from "../scripts/check-licenses.mjs";

test("single licenses: permissive allowed, MPL/LGPL listed, copyleft and unknown denied", () => {
  for (const id of ["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "CC0-1.0", "MIT-0", "BlueOak-1.0.0", "Python-2.0", "PSF-2.0", "Unlicense"])
    assert.equal(classify(id), "allowed", id);
  for (const id of ["MPL-2.0", "LGPL-3.0-or-later", "LGPL-2.1"]) assert.equal(classify(id), "listed", id);
  for (const id of ["GPL-3.0", "AGPL-3.0-only", "SSPL-1.0", "UNLICENSED", "SEE LICENSE IN LICENSE.md", "", undefined, null])
    assert.equal(classify(id), "denied", String(id));
});

test("SPDX expressions: OR takes the best side, AND the worst", () => {
  assert.equal(classify("(MIT OR GPL-3.0)"), "allowed");
  assert.equal(classify("MIT AND GPL-3.0"), "denied");
  assert.equal(classify("(MIT AND Zlib)"), "denied");
  assert.equal(classify("(MPL-2.0 OR Apache-2.0)"), "allowed");
  assert.equal(classify("MIT AND MPL-2.0"), "listed");
  assert.equal(classify("(BSD-3-Clause OR (GPL-2.0 AND MIT))"), "allowed");
  assert.equal(classify("Apache-2.0 WITH LLVM-exception"), "allowed");
  assert.equal(classify("(MIT OR"), "denied", "malformed");
  assert.equal(classify("MIT GPL-3.0"), "denied", "two ids with no operator");
});

test("checkLock skips the root and links, reports nested packages by name", () => {
  const { denied, listed } = checkLock({
    packages: {
      "": { license: "FSL-1.1-MIT" },
      "node_modules/a": { version: "1.0.0", license: "MIT" },
      "node_modules/a/node_modules/@s/b": { version: "2.0.0", license: "GPL-3.0" },
      "node_modules/c": { version: "1.0.0", license: "MPL-2.0" },
      "node_modules/d": { version: "1.0.0" },
      "node_modules/e": { link: true },
    },
  });
  assert.deepEqual(denied, [["@s/b@2.0.0", "GPL-3.0"], ["d@1.0.0", "(none)"]]);
  assert.deepEqual(listed, [["c@1.0.0", "MPL-2.0"]]);
});
