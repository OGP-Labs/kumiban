// SPDX-License-Identifier: FSL-1.1-MIT
// No network in unit tests. Loaded before every test file (`--import ./test/net-guard.ts` in package.json and CI; also
// imported by test/helpers.ts so a file run on its own is covered): any socket, fetch or DNS lookup fails loudly.
// NET_GUARD_REPORT=1 logs each attempt to stderr and lets it through instead, to find every offender in one run.
import dns from "node:dns";
import net from "node:net";

const report = process.env.NET_GUARD_REPORT === "1";
const blocked = (what: string) => {
  const msg = `tests make no network connections (${what})`;
  if (!report) throw new Error(msg);
  console.error(`[net-guard] ${msg}\n${new Error().stack?.split("\n").slice(2, 6).join("\n") ?? ""}`);
};
// promise APIs reject rather than throw, as a real failure would
const guard = <T extends object, K extends keyof T>(obj: T, key: K, what: (args: unknown[]) => string, promise = false) => {
  const real = obj[key] as unknown as (...a: unknown[]) => unknown;
  if ((real as { netGuard?: boolean }).netGuard) return; // already installed
  const fake = promise
    ? async function (this: unknown, ...args: unknown[]) { blocked(what(args)); return real.apply(this, args); }
    : function (this: unknown, ...args: unknown[]) { blocked(what(args)); return real.apply(this, args); };
  (fake as { netGuard?: boolean }).netGuard = true;
  obj[key] = fake as T[K];
};

guard(net.Socket.prototype, "connect", () => "socket");
// fetch rejects (as a real failed fetch does) rather than throwing, so `fetch(...).catch(...)` behaves the same
const realFetch = globalThis.fetch;
if (!(realFetch as { netGuard?: boolean }).netGuard) {
  const fake = (async (...args: Parameters<typeof fetch>) => { blocked(`fetch ${String(args[0])}`); return realFetch(...args); }) as typeof fetch & { netGuard?: boolean };
  fake.netGuard = true;
  globalThis.fetch = fake;
}
for (const k of ["lookup", "resolve", "resolve4", "resolve6", "resolveAny"] as const) {
  guard(dns, k, (a) => `dns.${k} ${String(a[0])}`);
  guard(dns.promises, k, (a) => `dns.promises.${k} ${String(a[0])}`, true);
}
