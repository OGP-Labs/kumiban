// SPDX-License-Identifier: FSL-1.1-MIT
// The installed app's launch screen on iPhone and iPad (1.22.3). iOS shows an apple-touch-startup-image whose media query
// matches the device exactly, or a blank white screen; Android and desktop Chrome build theirs from the manifest's name,
// background_color and icon. One image per device size and theme: the brand mark (design/brand/svg) centred on the
// first paint's background, --bg in design/tokens.css. Made by scripts/splash-images.ts, served from design/landing-page/splash/.
export interface SplashDevice { w: number; h: number; dpr: number } // CSS px, portrait
export const SPLASH_DEVICES: SplashDevice[] = [
  { w: 440, h: 956, dpr: 3 }, // iPhone 16 and 17 Pro Max
  { w: 430, h: 932, dpr: 3 }, // iPhone 14 Pro Max, 15 Plus and Pro Max, 16 Plus
  { w: 428, h: 926, dpr: 3 }, // iPhone 12 and 13 Pro Max, 14 Plus
  { w: 420, h: 912, dpr: 3 }, // iPhone Air
  { w: 414, h: 896, dpr: 3 }, // iPhone XS Max, 11 Pro Max
  { w: 414, h: 896, dpr: 2 }, // iPhone XR, 11
  { w: 414, h: 736, dpr: 3 }, // iPhone 6s to 8 Plus
  { w: 402, h: 874, dpr: 3 }, // iPhone 16 Pro, 17, 17 Pro
  { w: 393, h: 852, dpr: 3 }, // iPhone 14 Pro, 15, 15 Pro, 16
  { w: 390, h: 844, dpr: 3 }, // iPhone 12, 13, 14, 16e
  { w: 375, h: 812, dpr: 3 }, // iPhone X, XS, 11 Pro, 12 and 13 mini
  { w: 375, h: 667, dpr: 2 }, // iPhone SE, 6s to 8
  { w: 1032, h: 1376, dpr: 2 }, // iPad Pro 13"
  { w: 1024, h: 1366, dpr: 2 }, // iPad Pro 12.9", iPad Air 13"
  { w: 834, h: 1210, dpr: 2 }, // iPad Pro 11" (M4)
  { w: 834, h: 1194, dpr: 2 }, // iPad Pro 11", iPad Air 11"
  { w: 820, h: 1180, dpr: 2 }, // iPad Air, iPad (10th gen and later)
  { w: 810, h: 1080, dpr: 2 }, // iPad (7th to 9th gen)
  { w: 768, h: 1024, dpr: 2 }, // older iPad, iPad mini 5
  { w: 744, h: 1133, dpr: 2 }, // iPad mini 6 and later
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
// iOS uses a startup image only for a home-screen app that declares itself a web app (apple-mobile-web-app-capable);
// the manifest's display: standalone alone isn't enough (1.22.6), so the tag leads the links
export const WEB_APP_META = '<meta name="apple-mobile-web-app-capable" content="yes">';
export function splashLinks() {
  return WEB_APP_META + "\n" + SPLASH_DEVICES.flatMap((d) => (Object.keys(SPLASH_THEMES) as SplashTheme[]).map((t) =>
    `<link rel="apple-touch-startup-image" href="/${splashFile(d, t)}" media="(device-width: ${d.w}px) and (device-height: ${d.h}px) and (-webkit-device-pixel-ratio: ${d.dpr}) and (orientation: portrait) and (prefers-color-scheme: ${t})">`)).join("\n");
}
