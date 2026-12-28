// SPDX-License-Identifier: FSL-1.1-MIT
// Pure helpers for turning on browser push (1.25.2; used by src/web/integration/push.ts, tested without a browser):
// the server's key as bytes, the device's label, and whether this is an iPhone or iPad outside the home screen app.

// the server's public key is base64url (no padding); PushManager.subscribe wants the raw bytes
export function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64url.length / 4) * 4, "=");
  const bin = atob(b64), out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// "Safari on iPhone", "Chrome on macOS": the device's label in the list
export function deviceLabel(ua: string, touchMac = false): string {
  const sys = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (touchMac && /Macintosh/.test(ua)) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return sys ? `${br} on ${sys}` : br;
}

// iPhone and iPad (iPadOS reports a Mac with touch) in the browser, not opened from the home screen: push needs the
// installed app there
export function iosNotInstalled(ua: string, touchPoints: number, standalone: boolean): boolean {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  return ios && !standalone;
}
