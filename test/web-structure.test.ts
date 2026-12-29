// SPDX-License-Identifier: FSL-1.1-MIT
// Web code structure (1.4.0; docs/web-structure.md): src/web/ui holds presentation and gets data only through the
// public modules of src/web/integration. A ui file never imports the HTTP client (integration/api.ts), boot and routes
// (integration/app.tsx) or server code, and never calls fetch, XMLHttpRequest or EventSource itself. Only main.tsx and
// index.html sit directly in src/web. Static checks on the source, no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const web = path.join(root, "src", "web");
const INTERNAL = ["src/web/integration/api.ts", "src/web/integration/app.tsx"];

const SPEC = /^\s*(?:import|export)\b[^"'`]*?\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;

// the rule broken by one ui file (path relative to the repo), or none
export function violations(file: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(SPEC)) {
    const spec = m[1] ?? m[2] ?? m[3] ?? "";
    if (!spec.startsWith(".")) continue;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    if (INTERNAL.includes(target)) out.push(`${file} imports ${target} (internal to integration/; use a data module)`);
    if (target.startsWith("src/server/")) out.push(`${file} imports server code ${target}`);
  }
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1"); // comments may say "fetch("
  if (/(?<![\w$.])fetch\s*\(|\bXMLHttpRequest\b|\bEventSource\b/.test(code)) out.push(`${file} calls the network itself (fetch, XMLHttpRequest or EventSource); use integration/`);
  return out;
}

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : /\.tsx?$/.test(e.name) ? [p] : [];
});
const rel = (p: string) => path.relative(root, p).split(path.sep).join("/");

test("the check catches each broken rule", () => {
  const f = "src/web/ui/board.tsx";
  assert.equal(violations(f, `import { get } from "../integration/api.ts";`).length, 1);
  assert.equal(violations(f, `import { App } from "../integration/app.tsx";`).length, 1);
  assert.equal(violations(f, `export { get } from "../integration/api.ts";`).length, 1);
  assert.equal(violations("src/web/ui/components/icons.tsx", `import type { Db } from "../../../server/db/index.ts";`).length, 1);
  assert.equal(violations(f, `const r = await fetch("/api/me");`).length, 1);
  assert.equal(violations(f, `const x = new XMLHttpRequest();`).length, 1);
  assert.deepEqual(violations(f, `import { loadBoard } from "../integration/boards.ts";\nimport type { Card } from "../integration/types.ts";\n// never fetch() here\nconst a = { fetch: 1 }; a.fetch;`), []);
});

test("ui files get data only through integration's public modules", () => {
  const files = walk(path.join(web, "ui"));
  assert.ok(files.length > 50, "ui/ holds the screens");
  const bad = files.flatMap((p) => violations(rel(p), fs.readFileSync(p, "utf8")));
  assert.deepEqual(bad, []);
});

test("only main.tsx, index.html, ui/ and integration/ sit directly in src/web", () => {
  const entries = fs.readdirSync(web, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
  assert.deepEqual(entries, ["index.html", "integration/", "main.tsx", "ui/"]);
});

test("every prototype screen and component has its ui file", () => {
  const screens = ["shell", "home", "board", "card-detail", "decisions", "chat", "agents", "memory", "settings", "board-settings", "onboarding", "auth", "system", "legal", "import", "loading", "search", "notifications", "usage"];
  for (const s of screens) {
    assert.ok(fs.existsSync(path.join(root, "prototype", "screens", `${s}.js`)), `prototype/screens/${s}.js`);
    assert.ok(fs.existsSync(path.join(web, "ui", `${s}.tsx`)), `src/web/ui/${s}.tsx`);
  }
  for (const c of ["icons", "files", "avatars", "dialogs", "chips", "toasts", "inputs"]) assert.ok(fs.existsSync(path.join(web, "ui", "components", `${c}.tsx`)), `src/web/ui/components/${c}.tsx`);
});
