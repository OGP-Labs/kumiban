// SPDX-License-Identifier: FSL-1.1-MIT
// No font flash (1.21.8): the landing page and the app's page get, in their <head>, a preload for each latin Inter file
// their first screen uses, plus the latin Inter @font-face rules and the "Inter Fallback" face from the built fonts
// stylesheet (src/web/ui/styles/fonts.css), so the browser fetches the fonts while it parses the HTML instead of after
// the stylesheet, and text painted before Inter arrives already has Inter's metrics (no re-wrap when it swaps).

// the built stylesheet (assets/fonts-*.css, from the Vite manifest) and its text
export interface Fonts { file: string; css: string }

// first-screen weights: the landing's nav, hero and buttons (400 text, 500 links, 600 buttons, 800 the headline); the
// app's sign-in page and shell (400, 500, 600). The other weights keep their rules and load when used.
export const LANDING_WEIGHTS = [400, 500, 600, 800];
export const APP_WEIGHTS = [400, 500, 600];

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const FAMILY = /font-family:\s*(["']?)([^;"'}]+)\1/;
const LATIN = /url\(["']?(\/assets\/inter-latin-(\d+)-normal-[^)"']+\.woff2)["']?\)/;

// the latin Inter rules (with their woff2 file per weight) and the fallback rule in the built stylesheet
function faces(css: string) {
  const latin = new Map<number, { rule: string; url: string }>();
  const fallback: string[] = [];
  for (const rule of css.match(/@font-face\s*\{[^}]*\}/g) ?? []) {
    const family = FAMILY.exec(rule)?.[2]?.trim();
    const m = LATIN.exec(rule);
    if (family === "Inter" && m?.[1] && m[2]) latin.set(Number(m[2]), { rule, url: m[1] });
    else if (family === "Inter Fallback") fallback.push(rule);
  }
  return { latin, fallback };
}

// the <head> block: preloads for `weights`, then one <style> with the latin Inter rules and the fallback face. A build
// whose stylesheet lacks one of them is broken: fail at startup, like a missing manifest (src/server/web.ts).
export function fontHead(fonts: Fonts, weights: number[]) {
  const { latin, fallback } = faces(fonts.css);
  const missing = weights.filter((w) => !latin.has(w));
  if (missing.length) throw new Error(`${fonts.file} has no latin Inter @font-face for weight ${missing.join(", ")}`);
  if (!fallback.length) throw new Error(`${fonts.file} has no "Inter Fallback" @font-face`);
  const preload = weights.map((w) => `<link rel="preload" href="${attr((latin.get(w) as { url: string }).url)}" as="font" type="font/woff2" crossorigin>`);
  const rules = [...latin.keys()].sort((a, b) => a - b).map((w) => (latin.get(w) as { rule: string }).rule);
  return `${preload.join("\n")}\n<style>${fallback.join("")}${rules.join("")}</style>`;
}
