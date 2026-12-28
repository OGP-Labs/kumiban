// SPDX-License-Identifier: FSL-1.1-MIT
// 1.25.0, "not while open" (SPEC §6.4 "Push"): while the page is visible, tell the server once on becoming visible and
// then every 60 s, so no push goes to someone who has Kumiban in front of them. Nothing is sent while the page is
// hidden. A server without push (404) stops it for this page load. Not a screen: wiring only, started by app.tsx.
import { api } from "./api.ts";
import { ApiErr } from "./errors.ts";

export const PRESENT_EVERY_MS = 60e3;
export function startPresence(doc: Document = document): () => void {
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    doc.removeEventListener("visibilitychange", onVisible);
  };
  const ping = () => {
    if (stopped || doc.visibilityState !== "visible") return;
    api("POST", "/me/present").catch((e: unknown) => { if (e instanceof ApiErr && e.status === 404) stop(); });
  };
  const onVisible = () => { if (doc.visibilityState === "visible") ping(); };
  const timer = setInterval(ping, PRESENT_EVERY_MS);
  doc.addEventListener("visibilitychange", onVisible);
  ping();
  return stop;
}
