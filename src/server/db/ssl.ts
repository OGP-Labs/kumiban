// SPDX-License-Identifier: FSL-1.1-MIT
// TLS to Postgres, from DB_SSL. Managed Postgres needs TLS; node-postgres reads `sslmode` in the URL strictly
// (require means verify-full), so DB_SSL decides and any ssl* parameters in the URL are dropped when it is set.
import type { ConnectionOptions } from "node:tls";

export type DbSslMode = "off" | "require" | "verify";

export function parseDbSsl(v: string | undefined): DbSslMode {
  const s = (v ?? "").trim().toLowerCase();
  if (s === "" || s === "off" || s === "false" || s === "disable") return "off";
  if (s === "require" || s === "verify") return s;
  throw new Error(`DB_SSL must be off, require or verify (got "${v}")`);
}

// off: whatever the URL says. require: encrypted, certificate not checked. verify: certificate checked
// against the system roots, or against DB_SSL_CA (PEM text; "\n" escapes allowed) when the provider has its own CA.
export function pgSsl(mode: DbSslMode, ca?: string): false | ConnectionOptions {
  if (mode === "off") return false;
  if (mode === "require") return { rejectUnauthorized: false };
  const pem = ca?.trim() ? ca.replace(/\\n/g, "\n") : undefined;
  return pem ? { rejectUnauthorized: true, ca: pem } : { rejectUnauthorized: true };
}

const URL_SSL_PARAMS = ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert", "uselibpqcompat"];

export function withoutSslParams(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  for (const p of URL_SSL_PARAMS) u.searchParams.delete(p);
  return u.toString();
}

// Pool options for a connection string, given DB_SSL and DB_SSL_CA.
export function poolSsl(url: string, mode: DbSslMode, ca?: string): { connectionString: string; ssl?: ConnectionOptions } {
  const ssl = pgSsl(mode, ca);
  return ssl ? { connectionString: withoutSslParams(url), ssl } : { connectionString: url };
}
