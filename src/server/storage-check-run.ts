// SPDX-License-Identifier: FSL-1.1-MIT
// What `npm run storage:check` tests: that a browser at APP_URL can upload and download through the store's signed
// links, and that downloads come back as files, never pages (SPEC §6c). Stores differ here (Supabase Storage, for
// one, has no bucket CORS API), so this checks the real store instead of trusting its docs. Leaves nothing behind.
import crypto from "node:crypto";
import type { Storage } from "./storage.ts";

export interface CheckResult { name: string; ok: boolean; required: boolean; detail: string }
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function runStorageCheck(o: { storage: Storage; appUrl: string; fetch?: Fetch }): Promise<CheckResult[]> {
  const f = o.fetch ?? fetch;
  const origin = new URL(o.appUrl).origin;
  const out: CheckResult[] = [];
  const add = (name: string, ok: boolean, detail: string, required = true) => out.push({ name, ok, required, detail });
  const allows = (r: Response) => { const a = r.headers.get("access-control-allow-origin"); return a === "*" || a === origin; };

  const key = `storage-check/${crypto.randomUUID()}.html`;
  const body = new TextEncoder().encode("<!doctype html><p>Kumiban storage check</p>\n");
  const mime = "text/html";
  try {
    const up = await o.storage.uploadUrl(key, { mime, size: body.byteLength, expiresSec: 120 });

    const pre = await f(up.url, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "content-type" } });
    add("Browser upload allowed (CORS preflight)", pre.ok && allows(pre), `status ${pre.status}, allow-origin ${pre.headers.get("access-control-allow-origin") ?? "none"}`);

    const put = await f(up.url, { method: "PUT", headers: { ...up.headers, Origin: origin }, body });
    add("Upload through a signed link", put.ok, `status ${put.status}`);
    add("Upload response readable by the browser (CORS)", allows(put), `allow-origin ${put.headers.get("access-control-allow-origin") ?? "none"}`);

    const size = await o.storage.size(key);
    add("Stored size matches", size === body.byteLength, `stored ${size ?? "nothing"}, sent ${body.byteLength}`);

    // A link signed for one size should refuse another. Kumiban also checks the size after upload, so this is advisory.
    const other = await o.storage.uploadUrl(`${key}.size`, { mime, size: body.byteLength, expiresSec: 120 });
    const bigger = await f(other.url, { method: "PUT", headers: { ...other.headers, Origin: origin }, body: new Uint8Array(body.byteLength + 64) });
    add("Signed size enforced by the store", !bigger.ok, bigger.ok ? "a larger file was accepted; Kumiban's own size check still applies" : `refused with ${bigger.status}`, false);
    if (bigger.ok) await o.storage.remove(`${key}.size`).catch(() => {});

    const dl = await o.storage.downloadUrl(key, { fileName: "check.html", mime, expiresSec: 120 });
    const get = await f(dl, { headers: { Origin: origin } });
    const disp = get.headers.get("content-disposition") ?? "";
    const type = get.headers.get("content-type") ?? "";
    add("Download through a signed link", get.ok, `status ${get.status}`);
    add("Downloads are files, not pages (Content-Disposition: attachment)", /^attachment\b/i.test(disp), `content-disposition "${disp || "none"}"`);
    add("HTML is not served as HTML (Content-Type override)", !/text\/html/i.test(type), `content-type "${type || "none"}"`);
    add("Download readable by the browser (CORS)", allows(get), `allow-origin ${get.headers.get("access-control-allow-origin") ?? "none"}`);
    await get.arrayBuffer().catch(() => {});
  } catch (e) {
    add("Store reachable with these settings", false, (e as Error).message);
  } finally {
    await o.storage.remove(key).catch(() => {});
  }
  return out;
}
