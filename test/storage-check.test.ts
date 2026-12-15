// SPDX-License-Identifier: FSL-1.1-MIT
// npm run storage:check (SPEC §6c): the checks against a fake store, one that behaves and ones that don't. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Storage } from "../src/server/storage.ts";
import { runStorageCheck } from "../src/server/storage-check-run.ts";

const APP = "https://kumiban.example.com";

// A fake S3 store: signed links are "https://store.example.com/<op>/<key>?size=n"; behaviour switches per test.
function fake(o: { cors?: string | null; disposition?: boolean; typeOverride?: boolean; enforceSize?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const cors = o.cors === undefined ? APP : o.cors;
  const h = (extra: Record<string, string> = {}) => new Headers({ ...(cors ? { "access-control-allow-origin": cors } : {}), ...extra });
  const storage: Storage = {
    driver: "s3",
    async uploadUrl(key, u) { return { url: `https://store.example.com/put/${key}?size=${u.size}`, method: "PUT", headers: { "content-type": u.mime } }; },
    async downloadUrl(key, d) { return `https://store.example.com/get/${key}?name=${encodeURIComponent(d.fileName)}&mime=${encodeURIComponent(d.mime)}`; },
    async size(key) { return files.get(key)?.byteLength ?? null; },
    async remove(key) { files.delete(key); },
    async removePrefix(prefix) { for (const k of [...files.keys()]) if (k.startsWith(prefix)) files.delete(k); },
    async put(key, bytes) { files.set(key, bytes); },
    async read(key) { return files.get(key) ?? null; },
  };
  const fetch = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const [, op, ...rest] = u.pathname.split("/");
    const key = rest.join("/");
    if (init.method === "OPTIONS") return new Response(null, { status: cors ? 200 : 403, headers: h() });
    if (op === "put") {
      const bytes = new Uint8Array(init.body as Uint8Array);
      if (o.enforceSize !== false && bytes.byteLength !== Number(u.searchParams.get("size"))) return new Response("bad size", { status: 403, headers: h() });
      files.set(key, bytes);
      return new Response(null, { status: 200, headers: h() });
    }
    const f = files.get(key);
    if (!f) return new Response("missing", { status: 404, headers: h() });
    return new Response(new Uint8Array(f), { status: 200, headers: h({
      "content-type": o.typeOverride === false ? u.searchParams.get("mime")! : "application/octet-stream",
      ...(o.disposition === false ? {} : { "content-disposition": `attachment; filename="${u.searchParams.get("name")}"` }),
    }) });
  };
  return { storage, fetch, files };
}

const failed = (r: Awaited<ReturnType<typeof runStorageCheck>>) => r.filter((x) => !x.ok && x.required).map((x) => x.name);

test("a store that behaves passes every check and is left empty", async () => {
  const s = fake();
  const r = await runStorageCheck({ storage: s.storage, appUrl: APP, fetch: s.fetch });
  assert.deepEqual(failed(r), []);
  assert.ok(r.every((x) => x.ok));
  assert.equal(s.files.size, 0, "the check file is removed");
});

test("a wildcard CORS rule counts as allowed", async () => {
  const s = fake({ cors: "*" });
  assert.deepEqual(failed(await runStorageCheck({ storage: s.storage, appUrl: APP, fetch: s.fetch })), []);
});

test("no CORS for APP_URL fails the browser checks", async () => {
  const s = fake({ cors: null });
  const f = failed(await runStorageCheck({ storage: s.storage, appUrl: APP, fetch: s.fetch }));
  assert.ok(f.includes("Browser upload allowed (CORS preflight)"));
  assert.ok(f.includes("Download readable by the browser (CORS)"));
});

test("ignored response overrides fail: downloads would open as pages", async () => {
  const s = fake({ disposition: false, typeOverride: false });
  const f = failed(await runStorageCheck({ storage: s.storage, appUrl: APP, fetch: s.fetch }));
  assert.ok(f.includes("Downloads are files, not pages (Content-Disposition: attachment)"));
  assert.ok(f.includes("HTML is not served as HTML (Content-Type override)"));
});

test("an unenforced signed size is a note, not a failure, and its file is removed", async () => {
  const s = fake({ enforceSize: false });
  const r = await runStorageCheck({ storage: s.storage, appUrl: APP, fetch: s.fetch });
  const size = r.find((x) => x.name === "Signed size enforced by the store")!;
  assert.equal(size.ok, false);
  assert.equal(size.required, false);
  assert.deepEqual(failed(r), []);
  assert.equal(s.files.size, 0);
});

test("an unreachable store is reported, not thrown", async () => {
  const s = fake();
  const r = await runStorageCheck({ storage: s.storage, appUrl: APP, fetch: async () => { throw new Error("getaddrinfo ENOTFOUND"); } });
  assert.deepEqual(failed(r), ["Store reachable with these settings"]);
});
