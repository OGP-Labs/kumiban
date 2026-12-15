// SPDX-License-Identifier: FSL-1.1-MIT
// Outgoing requests to addresses someone else chose (agent URL uploads, webhooks; SPEC §6c, §11): resolve the name
// once, refuse private and loopback addresses, then connect to that same checked address. Resolving again at connect
// time would let a name answer with a public address for the check and a private one for the request (DNS rebinding).
// The Host header and the TLS server name (SNI) stay the URL's host name, so certificates are checked as usual.
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";

export type Resolve = (host: string) => Promise<string[]>;
export const systemResolve: Resolve = async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((r) => r.address);
export class BlockedAddress extends Error {}

// the one address a request may connect to, or BlockedAddress when the name is unknown or any answer is private
export async function checkedAddress(host: string, isPrivate: (ip: string) => boolean, resolve: Resolve = systemResolve): Promise<string> {
  const h = host.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(h) ? [h] : await resolve(h).catch(() => [] as string[]);
  if (!addrs.length || addrs.some(isPrivate)) throw new BlockedAddress(`${h} resolves to a private or unknown address`);
  return addrs[0]!;
}

// a socket lookup that always answers with the checked address, whatever name it is asked for
export function pinnedLookup(address: string): LookupFunction {
  const family = net.isIP(address) || 4;
  return ((_host: string, opts: { all?: boolean } | number | undefined, cb: (...a: unknown[]) => void) => {
    const all = typeof opts === "object" && !!opts?.all;
    process.nextTick(() => (all ? cb(null, [{ address, family }]) : cb(null, address, family)));
  }) as unknown as LookupFunction;
}

// a fetch that connects only to `address` (no redirects are followed: the caller sees 3xx as it is)
export function pinnedFetch(address: string): typeof fetch {
  return ((input: string | URL, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const u = new URL(String(input)), host = u.hostname.replace(/^\[|\]$/g, "");
    const mod = u.protocol === "https:" ? https : http;
    const headers: Record<string, string> = {};
    new Headers(init.headers ?? {}).forEach((v, k) => { headers[k] = v; });
    const req = mod.request(u, { method: init.method ?? "GET", headers, lookup: pinnedLookup(address), ...(init.signal ? { signal: init.signal } : {}), ...(u.protocol === "https:" && !net.isIP(host) ? { servername: host } : {}) }, (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(", ") : v);
      const status = res.statusCode ?? 502, empty = status === 204 || status === 205 || status === 304 || (init.method ?? "GET") === "HEAD";
      if (empty) res.resume();
      resolve(new Response(empty ? null : (Readable.toWeb(res) as unknown as ReadableStream), { status, headers: h }));
    });
    req.on("error", reject);
    if (init.body !== undefined && init.body !== null) req.write(init.body as string | Uint8Array);
    req.end();
  })) as typeof fetch;
}
