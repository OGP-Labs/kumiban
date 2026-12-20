// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.8: no font flash (the landing and the app's page preload their first screen's Inter files, carry the latin faces
// inline and stack a metric-matched "Inter Fallback" after Inter), and the Terms say sign-up on kumiban.com is open.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readEnv } from "../src/server/env.ts";
import { APP_WEIGHTS, LANDING_WEIGHTS, fontHead } from "../src/server/fonts.ts";
import { landingHtml } from "../src/server/web.ts";
import { LAST_UPDATED, LEGAL, TERMS_UPDATED } from "../src/web/ui/lib/legal.ts";
import { APP_URL, FONTS_CSS } from "./helpers.ts";

const read = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const fonts = { file: "assets/fonts-xyz.css", css: FONTS_CSS };
const preloads = (html: string) => [...html.matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin>/g)].map((m) => m[1]);

test("landing: preloads the latin Inter woff2 of 400/500/600/800 before the stylesheet, with the faces inline", () => {
  const html = landingHtml(readEnv({ APP_URL }), fonts);
  assert.deepEqual(LANDING_WEIGHTS, [400, 500, 600, 800]);
  assert.deepEqual(preloads(html), ["/assets/inter-latin-400-normal-h400.woff2", "/assets/inter-latin-500-normal-h500.woff2", "/assets/inter-latin-600-normal-h600.woff2", "/assets/inter-latin-800-normal-h800.woff2"]);
  const style = /<style>(@font-face[\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  for (const w of [400, 500, 600, 700, 800]) assert.ok(style.includes(`url(/assets/inter-latin-${w}-normal-h${w}.woff2)`), `latin ${w} inline`);
  assert.ok(!style.includes("cyrillic") && !style.includes("JetBrains"), "only the latin Inter faces are inline; the rest stay in the stylesheet");
  assert.ok(style.includes('font-family:"Inter Fallback"') && style.includes("size-adjust:107.12%") && style.includes("ascent-override:90.44%") && style.includes("descent-override:22.52%") && style.includes("line-gap-override:0%"));
  const at = (s: string) => html.indexOf(s);
  assert.ok(at("<link rel=\"preload\"") > 0 && at("<link rel=\"preload\"") < at('<link rel="stylesheet" href="/assets/fonts-xyz.css">'), "preloads come before the stylesheet");
  assert.ok(html.includes("font-family: Inter, 'Inter Fallback', system-ui, sans-serif") && !html.includes("font-family: Inter, system-ui"), "the fallback is second in the page's stack");
  assert.ok(!landingHtml(readEnv({ APP_URL }), null).includes('rel="preload"'), "no build, no preloads");
});

test("app shell: preloads 400/500/600; a build missing a face or the fallback fails loudly", () => {
  assert.deepEqual(preloads(fontHead(fonts, APP_WEIGHTS)), ["/assets/inter-latin-400-normal-h400.woff2", "/assets/inter-latin-500-normal-h500.woff2", "/assets/inter-latin-600-normal-h600.woff2"]);
  assert.throws(() => fontHead({ ...fonts, css: FONTS_CSS.replace(/@font-face\{[^}]*inter-latin-500[^}]*\}/, "") }, APP_WEIGHTS), /no latin Inter @font-face for weight 500/);
  assert.throws(() => fontHead({ ...fonts, css: FONTS_CSS.replace(/@font-face\{font-family:"Inter Fallback"[^}]*\}/g, "") }, APP_WEIGHTS), /Inter Fallback/);
});

test("fonts.css: the fallback faces and every Inter stack in the app's CSS name Inter Fallback second", () => {
  const css = read("src/web/ui/styles/fonts.css");
  assert.equal(css.match(/@font-face\{font-family:"Inter Fallback";[^}]*size-adjust:107\.12%;ascent-override:90\.44%;descent-override:22\.52%;line-gap-override:0%\}/g)?.length, 2);
  for (const f of ["src/web/ui/styles/base.css", "src/web/ui/shell.css", "src/server/offline.ts"]) assert.doesNotMatch(read(f), /Inter,system-ui/, f);
  assert.match(read("src/web/ui/styles/base.css"), /:root\{--font-head:Inter,"Inter Fallback",system-ui,sans-serif\}:root\.th-warm\{--font-head:'Plus Jakarta Sans',Inter,"Inter Fallback",system-ui,sans-serif\}/);
});

test("terms: sign-up on kumiban.com is open; the design copy says the same, dated December 20", () => {
  const first = LEGAL.terms.sections[0]!.body[0]!;
  assert.ok(first.k === "p");
  assert.equal(first.t, "Kumiban is a board for teams and their AI agents, provided at kumiban.com by OGP Labs Pte. Ltd. (“we”). Anyone can create an account on kumiban.com, or join a workspace by invitation. When you create an account or accept an invitation and use Kumiban, you agree to these terms on behalf of yourself or, if you use it for work, the organisation you work for.");
  const md = read("design/legal/terms.md");
  assert.ok(md.includes(first.t) && md.includes(`Last updated ${TERMS_UPDATED} · For kumiban.com.`));
  assert.equal(TERMS_UPDATED, "December 20, 2026");
  assert.equal(LAST_UPDATED, "December 17, 2026", "the Privacy policy didn't change");
  assert.ok(read("design/legal/privacy.md").includes(`Last updated ${LAST_UPDATED}`));
});
