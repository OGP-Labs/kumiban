// SPDX-License-Identifier: FSL-1.1-MIT
// The installed app's launch screen on iPhone and iPad (1.22.3). iOS shows an apple-touch-startup-image whose media query
// matches the device exactly, or a blank white screen; Android and desktop Chrome build theirs from the manifest's name,
// background_color and icon. One image per device size and theme: the brand mark (design/brand/svg) centred on the
// first paint's background, --bg in design/tokens.css. Made by scripts/splash-images.ts, served from design/landing-page/splash/.
export interface SplashDevice { w: number; h: number; dpr: number } // CSS px, portrait
export const SPLASH_DEVICES: SplashDevice[] = [
  { w: 440, h: 956, dpr: 3 }, // iPhone 16 Pro Max
  { w: 430, h: 932, dpr: 3 }, // iPhone 14 Pro Max, 15 Plus and Pro Max, 16 Plus
  { w: 402, h: 874, dpr: 3 }, // iPhone 16 Pro
  { w: 393, h: 852, dpr: 3 }, // iPhone 14 Pro, 15, 15 Pro, 16
  { w: 390, h: 844, dpr: 3 }, // iPhone 12, 13, 14
  { w: 1024, h: 1366, dpr: 2 }, // iPad Pro 12.9"
];
export const SPLASH_THEMES = {
  light: { bg: "#F7F7F5", mark: "design/brand/svg/kumiban-mark.svg" },
  dark: { bg: "#111214", mark: "design/brand/svg/kumiban-mark-dark-bg.svg" },
} as const;
export type SplashTheme = keyof typeof SPLASH_THEMES;
export const SPLASH_MARK_PX = 128; // the mark's width in CSS px, as large as the home-screen icon

export const splashFile = (d: SplashDevice, t: SplashTheme) => `splash/apple-splash-${d.w * d.dpr}x${d.h * d.dpr}-${t}.png`;
export const SPLASH_FILES = SPLASH_DEVICES.flatMap((d) => (Object.keys(SPLASH_THEMES) as SplashTheme[]).map((t) => splashFile(d, t)));

// the link tags, one per line, for src/web/index.html and the landing page's head
export function splashLinks() {
  return SPLASH_DEVICES.flatMap((d) => (Object.keys(SPLASH_THEMES) as SplashTheme[]).map((t) =>
    `<link rel="apple-touch-startup-image" href="/${splashFile(d, t)}" media="(device-width: ${d.w}px) and (device-height: ${d.h}px) and (-webkit-device-pixel-ratio: ${d.dpr}) and (orientation: portrait) and (prefers-color-scheme: ${t})">`)).join("\n");
}
