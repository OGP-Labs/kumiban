// SPDX-License-Identifier: FSL-1.1-MIT
// One copy of the small helpers both sides use: uuid test, Postgres unique/foreign-key errors, link hosts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { UUID_RE } from "../src/shared/ids.ts";
import { isForeignKeyViolation, isUniqueViolation, pgCode } from "../src/server/db/errors.ts";
import { linkHost, urlHost } from "../src/shared/card-links.ts";
import { ApiErr, errMsg } from "../src/web/integration/errors.ts";

test("UUID_RE takes a uuid and nothing else", () => {
  assert.ok(UUID_RE.test("0b6f1c2e-6a4b-4e1f-9d3c-2a1b0c9d8e7f"));
  assert.ok(!UUID_RE.test("0b6f1c2e-6a4b-4e1f-9d3c-2a1b0c9d8e7f/x"));
});

test("Postgres error codes are read from the error or the cause drizzle wraps it in", () => {
  const wrapped = { message: "Failed query", cause: { code: "23505", constraint: "boards_ws_repo_key" } };
  assert.equal(pgCode(wrapped), "23505");
  assert.ok(isUniqueViolation(wrapped) && isUniqueViolation(wrapped, "boards_ws_repo_key"));
  assert.ok(!isUniqueViolation(wrapped, "workspaces_slug_key"));
  assert.ok(isForeignKeyViolation({ code: "23503" }) && !isForeignKeyViolation(new Error("x")));
});

test("link hosts and API error messages", () => {
  assert.equal(linkHost("https://www.GitHub.com/o/r"), "github.com");
  assert.equal(urlHost("http://localhost:8161/x"), "localhost:8161");
  assert.equal(urlHost("not a url"), "");
  assert.equal(errMsg(new ApiErr(409, { code: "taken", message: "That name is taken." }), "Couldn't save."), "That name is taken.");
  assert.equal(errMsg(new TypeError("fetch failed"), "Couldn't save."), "Couldn't save.");
});
