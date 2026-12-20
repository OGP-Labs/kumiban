// SPDX-License-Identifier: FSL-1.1-MIT
// Makes the iOS launch screens (src/server/splash.ts) from the brand mark SVGs with sharp (already a dependency):
// node scripts/splash-images.ts. Prints the link tags for src/web/index.html. Re-run when the mark or --bg changes.
import path from "node:path";
import fs from "node:fs";
import sharp from "sharp";
import { SPLASH_DEVICES, SPLASH_MARK_PX, SPLASH_THEMES, type SplashTheme, splashFile, splashLinks } from "../src/server/splash.ts";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const out = path.join(root, "design/landing-page");
fs.mkdirSync(path.join(out, "splash"), { recursive: true });
for (const d of SPLASH_DEVICES) {
  for (const t of Object.keys(SPLASH_THEMES) as SplashTheme[]) {
    const { bg, mark } = SPLASH_THEMES[t];
    const W = d.w * d.dpr, H = d.h * d.dpr, m = SPLASH_MARK_PX * d.dpr;
    const svg = fs.readFileSync(path.join(root, mark));
    const icon = await sharp(svg, { density: 72 * m / 48 }).resize(m, m).png().toBuffer();
    await sharp({ create: { width: W, height: H, channels: 3, background: bg } })
      .composite([{ input: icon, left: Math.round((W - m) / 2), top: Math.round((H - m) / 2) }])
      .png({ compressionLevel: 9, palette: true })
      .toFile(path.join(out, splashFile(d, t)));
  }
}
console.log(splashLinks());
