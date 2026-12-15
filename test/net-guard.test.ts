// SPDX-License-Identifier: FSL-1.1-MIT
// The no-network guard (test/net-guard.ts) covers sockets, fetch and DNS, in a file that never imports test/helpers.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import net from "node:net";
import "./net-guard.ts";

test("sockets, fetch and DNS lookups fail loudly in tests", async () => {
  assert.throws(() => new net.Socket().connect(80, "example.com"), /no network/);
  await assert.rejects(fetch("https://example.com"), /no network/);
  await assert.rejects(dns.promises.lookup("example.com"), /no network/);
  assert.throws(() => dns.lookup("example.com", () => {}), /no network/);
});
