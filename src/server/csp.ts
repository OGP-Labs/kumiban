// SPDX-License-Identifier: FSL-1.1-MIT
// Content-Security-Policy for every HTML page the server sends: scripts only from the app's own origin,
// plus the exact inline scripts the page carries, allowed by their SHA-256 hash (never 'unsafe-inline' for scripts).
// Styles allow 'unsafe-inline': React style props, the landing page's designed inline styles and the small pages'
// <style> blocks need it, and style injection can't run code. JSON responses (the API) carry no policy; file downloads
// keep their own sandboxed one.
import crypto from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./http.ts";
import type { StorageEnv } from "./storage.ts";
import { storageOrigins } from "./storage.ts";

const RUNS = new Set(["", "text/javascript", "application/javascript", "module"]);

// the hash source of every inline script that would run; data blocks such as JSON-LD never run, so need none
export function inlineScriptHashes(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1] ?? "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1] ?? "").toLowerCase();
    if (!RUNS.has(type)) continue;
    out.add(`'sha256-${crypto.createHash("sha256").update(m[2] ?? "", "utf8").digest("base64")}'`);
  }
  return [...out];
}

// Cloudflare Web Analytics (CLOUDFLARE_ANALYTICS_TOKEN): the beacon script and where it reports. Only the public
// landing page asks for these (src/server/web.ts); every other page's policy is unchanged.
export const CF_BEACON_SCRIPT = "https://static.cloudflareinsights.com";
export const CF_BEACON_CONNECT = "https://cloudflareinsights.com";

// Cloudflare Turnstile (1.18.0): its script and its challenge frame, only on the landing page with the "Request an
// invite" form on (src/server/web.ts)
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

export function cspHeader(html: string, storage: string[], o: { analytics?: boolean; turnstile?: boolean } = {}): string {
  const files = storage.length ? ` ${storage.join(" ")}` : "";
  return [
    "default-src 'self'",
    `script-src 'self'${o.analytics ? ` ${CF_BEACON_SCRIPT}` : ""}${o.turnstile ? ` ${TURNSTILE_ORIGIN}` : ""}${inlineScriptHashes(html).map((h) => ` ${h}`).join("")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${files}`,
    "font-src 'self' data:",
    `connect-src 'self'${files}${o.analytics ? ` ${CF_BEACON_CONNECT}` : ""}`,
    `media-src 'self' blob:${files}`,
    ...(o.turnstile ? [`frame-src ${TURNSTILE_ORIGIN}`] : []),
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function csp(storage: StorageEnv): MiddlewareHandler<AppEnv> {
  const origins = storageOrigins(storage);
  return async (c, next) => {
    await next();
    const res = c.res;
    if (!(res.headers.get("content-type") ?? "").startsWith("text/html") || res.headers.has("content-security-policy")) return;
    const html = res.body ? await res.clone().text() : "";
    const value = cspHeader(html, origins);
    try { res.headers.set("content-security-policy", value); } catch {
      const copy = new Response(res.body, res); // headers were immutable: re-wrap the same body
      copy.headers.set("content-security-policy", value);
      c.res = copy;
    }
  };
}
