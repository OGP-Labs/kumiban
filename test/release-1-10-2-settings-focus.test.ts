// SPDX-License-Identifier: FSL-1.1-MIT
// 1.10.2: opening Settings must not jump into the change-email password field.
// The Settings dialog focuses the first element marked data-autofocus, so only fields
// inside their own small dialog (the delete-account confirm) may carry the mark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/web/ui/settings.tsx", import.meta.url), "utf8");

test("the change-email form's password field is not autofocused", () => {
  const email = src.slice(src.indexOf('aria-labelledby="s-email"'), src.indexOf('id="time-zone"'));
  assert.ok(email.includes('label="Your password"'), "found the change-email form");
  assert.ok(!email.includes("data-autofocus"), "no data-autofocus in the inline email form");
});

test("the delete-account confirm keeps its autofocus (it is its own dialog)", () => {
  const del = src.slice(src.indexOf("<ConfirmDialog open title=\"Delete your account?\""));
  assert.ok(del.includes("data-autofocus"));
});
