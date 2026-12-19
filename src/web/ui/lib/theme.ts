// SPDX-License-Identifier: FSL-1.1-MIT
// Themes (SPEC §10): a class on <html> plus inline color-scheme, so nothing else can override the choice.
// The account's theme (users.theme) is the source of truth; localStorage only avoids a flash before /api/me answers.
import type { Theme } from "../../integration/types.ts";

const CLASSES: Record<Theme, string[]> = { system: [], light: ["t-light"], dark: ["t-dark"], crisp: ["t-light", "th-crisp"], warm: ["t-light", "th-warm"] };
export const THEMES: { id: Theme; label: string; hint: string }[] = [
  // theme descriptions
  { id: "system", label: "System", hint: "Matches your device: Light by day, Dark at night" }, { id: "light", label: "Light", hint: "Soft warm gray, easy on the eyes all day" },
  { id: "dark", label: "Dark", hint: "Low glare for late nights and dim rooms" }, { id: "crisp", label: "Crisp", hint: "Dark sidebar and sharp hairline cards" }, { id: "warm", label: "Warm", hint: "Sand tones and softer, rounder corners" },
];

export function applyTheme(t: Theme) {
  const el = document.documentElement;
  el.classList.remove("t-light", "t-dark", "th-crisp", "th-warm");
  el.classList.add(...(CLASSES[t] ?? []));
  el.style.colorScheme = t === "system" ? "light dark" : t === "dark" ? "dark" : "light";
  try { localStorage.setItem("kb-theme", t); } catch { /* private mode */ }
  themeColor();
}
// 1.21.0 (SPEC §11l): the installed app's title bar is the active theme's top bar colour (--panel). index.html's two
// media metas cover the first paint; from here one meta is kept and follows the theme (and the device, on System).
function themeColor() {
  const probe = document.createElement("i");
  probe.style.color = "var(--panel)";
  document.body?.appendChild(probe);
  const v = probe.isConnected ? getComputedStyle(probe).color : "";
  probe.remove();
  if (!v) return;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m, i) => { if (i === 0) { m.setAttribute("content", v); m.removeAttribute("media"); } else m.remove(); });
}
if (typeof window !== "undefined" && window.matchMedia) window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", themeColor);
export function initialTheme() {
  let t: string | null = null;
  try { t = localStorage.getItem("kb-theme"); } catch { /* private mode */ }
  applyTheme(t && t in CLASSES ? (t as Theme) : "system");
}
