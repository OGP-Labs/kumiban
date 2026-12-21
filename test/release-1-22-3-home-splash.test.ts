// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.3: Home board tiles are all the same height and Create board is the All boards grid's last cell; the installed
// app's iOS launch screens (light and dark) exist, are linked from the app's and the landing page's head, and are served.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sharp from "sharp";
import { readEnv } from "../src/server/env.ts";
import { landingHtml, web } from "../src/server/web.ts";
import type { Deps } from "../src/server/http.ts";
import { SPLASH_DEVICES, SPLASH_FILES, SPLASH_MARK_PX, SPLASH_THEMES, splashFile, splashLinks } from "../src/server/splash.ts";
import { APP_URL } from "./helpers.ts";

const read = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const tokens = read("design/tokens.css");

test("Home: Create board renders inside the All boards grid, and a tile with no agent working keeps the working line's height", () => {
  const src = read("src/web/ui/boards.tsx");
  const grid = src.match(/const tiles = \(l: BoardRef\[\], create\?: boolean\) => <div className="bgrid">[\s\S]*?<\/div>;/);
  assert.ok(grid, "one grid helper takes the Create board cell");
  assert.match(grid[0], /\{create && <button type="button" className="btile new"[^>]*>[\s\S]*Create board<\/button>\}<\/div>;$/, "Create board is the grid's last child");
  assert.ok(src.includes('{tiles(boards, ws.role !== "guest")}'), "All boards gets it, guests don't");
  assert.equal((src.match(/className="btile new"/g) ?? []).length, 1, "no second Create board row");
  assert.ok(!src.includes("bnew"), "the separate Create board grid is gone");
  assert.ok(src.includes(': <span className="small twork tworkx" aria-hidden="true">{"\\u00a0"}</span>}'), "an idle tile renders the working line empty and hidden");

  const css = read("src/web/ui/shell.css");
  assert.match(css, /\.bgrid\{[^}]*grid-auto-rows:1fr[^}]*\}/, "every grid row is as tall as the tallest tile");
  assert.ok(!css.includes(".bgrid.bnew"));
  assert.match(css, /\.twork\.tworkx\{visibility:hidden\}/, "the empty line takes space but shows nothing");
  // 1.23.0: the design update 2026-12-21 (prototype home.css) sets Create board to min-height:0;height:auto, a grid cell sized by its row
  assert.match(css, /\.btile\.new\{[^}]*min-height:0;height:auto/, "Create board takes its row's height, as the prototype's home.css");
});

test("splash: the manifest's background_color is the light first-paint background (--bg), as Chrome draws its launch screen from it", () => {
  const bg = tokens.match(/--bg:light-dark\((#[0-9A-F]{6}),(#[0-9A-F]{6})\)/);
  assert.ok(bg);
  for (const f of ["design/landing-page/site.webmanifest", "design/brand/site.webmanifest"]) assert.equal(JSON.parse(read(f)).background_color, bg[1], f);
  assert.equal(SPLASH_THEMES.light.bg, bg[1]);
  assert.equal(SPLASH_THEMES.dark.bg, bg[2]);
  assert.ok(read("src/web/index.html").includes(`html{background:light-dark(${bg[1]},${bg[2]})`), "the first frame after the launch screen has the same colour");
});

test("splash: one startup image per device size and theme, each linked with an exact media query and present at its size", async () => {
  assert.equal(SPLASH_FILES.length, SPLASH_DEVICES.length * 2);
  assert.ok(SPLASH_FILES.length >= 8 && SPLASH_FILES.length <= 48, "current iPhones and iPads, portrait");
  assert.ok(splashLinks().startsWith('<meta name="apple-mobile-web-app-capable" content="yes">\n'), "iOS ignores startup images without the web-app tag");
  const html = read("src/web/index.html");
  const links = [...html.matchAll(/<link rel="apple-touch-startup-image" href="\/([^"]+)" media="([^"]+)">/g)];
  assert.equal(links.length, SPLASH_FILES.length);
  assert.ok(html.includes(splashLinks()), "the app's head has the tags splash.ts makes");
  for (const d of SPLASH_DEVICES) {
    for (const t of ["light", "dark"] as const) {
      const f = splashFile(d, t);
      const l = links.find(([, href]) => href === f);
      assert.ok(l, `${f} is linked`);
      assert.equal(l[2], `(device-width: ${d.w}px) and (device-height: ${d.h}px) and (-webkit-device-pixel-ratio: ${d.dpr}) and (orientation: portrait) and (prefers-color-scheme: ${t})`);
      const buf = fs.readFileSync(new URL(`../design/landing-page/${f}`, import.meta.url));
      const meta = await sharp(buf).metadata();
      assert.equal(`${meta.width}x${meta.height}`, `${d.w * d.dpr}x${d.h * d.dpr}`, f);
      // the theme background at the corner, the brand mark's vermilion (light #E5484D, dark #FF6369) in the middle
      const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const hex = (x: number, y: number) => { const i = (y * info.width + x) * info.channels; return "#" + [...data.subarray(i, i + 3)].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase(); };
      assert.equal(hex(2, 2), SPLASH_THEMES[t].bg, `${f} background`);
      assert.equal(hex(Math.round(info.width / 2), Math.round(info.height / 2 - SPLASH_MARK_PX * d.dpr * 0.42)), t === "light" ? "#E5484D" : "#FF6369", `${f} mark`);
    }
  }
  const dir = fs.readdirSync(new URL("../design/landing-page/splash/", import.meta.url)).map((f) => `splash/${f}`).sort();
  assert.deepEqual(dir, [...SPLASH_FILES].sort(), "no stray images");
});

test("splash: the landing page links the same launch screens, and the server serves them as PNGs", async () => {
  const page = landingHtml(readEnv({ APP_URL }), null);
  assert.ok(page.includes(`<link rel="manifest" href="site.webmanifest">\n${splashLinks()}\n`), "right after the manifest link");
  assert.equal(page.split('rel="apple-touch-startup-image"').length, SPLASH_FILES.length + 1);
  const app = web({ env: readEnv({ APP_URL }), webDir: null } as unknown as Deps);
  const res = await app.request(`/${SPLASH_FILES[0]}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal((await app.request("/splash/other.png")).status, 404);
  assert.ok(read("vite.config.ts").includes("|splash/.*)?$"), "the dev server proxies them too");
});
