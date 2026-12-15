// SPDX-License-Identifier: FSL-1.1-MIT
// The prototype's copy of the landing page (prototype/screens/landing-source.js, window.LANDING_SRC) stays in step with
// design/landing-page/index.html. The copy differs only where the prototype has to (docs/fidelity/pages.md): it drops
// the four icon and manifest <link> tags, inlines the hero image as a data URI, and links the Slack app page by the
// prototype's hash route.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p));

test("landing-source.js decodes to design/landing-page/index.html, apart from the prototype's three differences", () => {
  const ctx: { LANDING_SRC?: string } = {};
  vm.runInNewContext(read("prototype/screens/landing-source.js").toString("utf8"), ctx);
  const copy = ctx.LANDING_SRC;
  assert.equal(typeof copy, "string");
  const hero = read("design/landing-page/product-board.webp").toString("base64");
  const expected = read("design/landing-page/index.html").toString("utf8")
    .replace(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*>\n/g, "")
    .replace('src="./product-board.webp"', `src="data:image/webp;base64,${hero}"`)
    .replace('href="/integrations/slack"', 'href="#integrations-slack"');
  assert.equal(copy, expected);
});
