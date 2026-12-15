#!/usr/bin/env node
// SPDX-License-Identifier: FSL-1.1-MIT
// License check (CI): every package in package-lock.json must carry a permissive license.
// Allowed outright, or allowed-but-listed (MPL/LGPL, used unmodified). Anything else fails,
// including a package with no license at all. Usage: npm run check:licenses
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ALLOWED = new Set([
  "MIT", "MIT-0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD",
  "CC0-1.0", "BlueOak-1.0.0", "Python-2.0", "Unlicense",
  "PSF-2.0", // the PSF License v2 (argparse 3, under markdown-it 15); argparse 2 shipped the same text as "Python-2.0"
  "OFL-1.1", // self-hosted fonts (SPEC "Source code and self-hosting")
]);
export const LISTED = new Set([
  "CC-BY-4.0", // caniuse-lite: browser-support data used by the web build, not shipped code
  "MPL-2.0", "LGPL-2.1", "LGPL-2.1-only", "LGPL-2.1-or-later", "LGPL-3.0", "LGPL-3.0-only", "LGPL-3.0-or-later",
]);

const RANK = { allowed: 0, listed: 1, denied: 2 };
const worst = (a, b) => (RANK[a] >= RANK[b] ? a : b);
const best = (a, b) => (RANK[a] <= RANK[b] ? a : b);

function single(id) {
  const bare = id.replace(/\+$/, "").replace(/\s+WITH\s+.*$/i, "");
  if (ALLOWED.has(bare)) return "allowed";
  if (LISTED.has(bare)) return "listed";
  return "denied";
}

/** Classify an SPDX expression: "allowed" | "listed" | "denied". OR takes the best side, AND the worst. */
export function classify(expr) {
  if (typeof expr !== "string" || !expr.trim()) return "denied";
  const tokens = expr.replace(/[()]/g, " $& ").trim().split(/\s+/);
  let i = 0;
  const primary = () => {
    const t = tokens[i++];
    if (t === "(") { const v = or(); if (tokens[i++] !== ")") throw new Error("unbalanced"); return v; }
    if (t === undefined || t === ")" || /^(AND|OR)$/i.test(t)) throw new Error("bad expression");
    let id = t;
    if (/^WITH$/i.test(tokens[i] ?? "")) { i += 2; }
    return single(id);
  };
  const and = () => { let v = primary(); while (/^AND$/i.test(tokens[i] ?? "")) { i++; v = worst(v, primary()); } return v; };
  const or = () => { let v = and(); while (/^OR$/i.test(tokens[i] ?? "")) { i++; v = best(v, and()); } return v; };
  try { const v = or(); return i === tokens.length ? v : "denied"; } catch { return "denied"; }
}

/** Check a parsed package-lock.json (v2/v3). Returns { denied, listed } as [name@version, license] pairs. */
export function checkLock(lock) {
  const denied = [], listed = [];
  for (const [path, pkg] of Object.entries(lock.packages ?? {})) {
    if (path === "" || pkg.link) continue;
    const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    const lic = typeof pkg.license === "string" ? pkg.license : undefined;
    const verdict = classify(lic);
    const row = [`${name}@${pkg.version ?? "?"}`, lic ?? "(none)"];
    if (verdict === "denied") denied.push(row); else if (verdict === "listed") listed.push(row);
  }
  return { denied, listed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lockPath = process.argv[2] ?? "package-lock.json";
  const { denied, listed } = checkLock(JSON.parse(readFileSync(lockPath, "utf8")));
  for (const [p, l] of listed) console.log(`listed (allowed, use unmodified): ${p}  ${l}`);
  for (const [p, l] of denied) console.error(`NOT ALLOWED: ${p}  ${l}`);
  if (denied.length) { console.error(`${denied.length} package(s) with a license not on the allow list.`); process.exit(1); }
  console.log(`Licenses OK (${lockPath}).`);
}
