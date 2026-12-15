// SPDX-License-Identifier: FSL-1.1-MIT
// In-app addresses name their workspace (1.3.0): /w/<short-name>/decisions/D-12, like github.com/<owner>/<repo>.
// The shell sets the workspace that's open (one per tab); every in-app link is built here. Pages about the person rather
// than a workspace (sign-in, onboarding, consent) stay outside /w/; "/app" itself still opens the last workspace.
let open = "";
export const setOpenWs = (slug: string) => { open = slug; };

// /w/<ws> for the open workspace, or another one; "/app" (which redirects) before any is open
export const wsBase = (ws?: { slug: string } | string) => {
  const s = typeof ws === "string" ? ws : ws?.slug ?? open;
  return s ? `/w/${encodeURIComponent(s)}` : "/app";
};
// wsPath("decisions/D-12") -> /w/acme/decisions/D-12; wsPath("?settings=account") -> /w/acme?settings=account
export const wsPath = (rest = "", ws?: { slug: string } | string) =>
  `${wsBase(ws)}${!rest ? "" : rest.startsWith("?") || rest.startsWith("#") || rest.startsWith("/") ? rest : `/${rest}`}`;

// /app/<rest> (links from before 1.3.0) -> /w/<ws>/<rest>, keeping the query and fragment
export function fromApp(pathname: string, ws: string) {
  const rest = pathname.replace(/^\/app(?=\/|$)/, "").replace(/\/+$/, "");
  return `/w/${encodeURIComponent(ws)}${rest}`;
}

// the workspace part of an in-app address: /w/<ws>/<rest> -> { ws, rest }
export function splitWsPath(pathname: string): { ws: string; rest: string } | null {
  const m = /^\/w\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!m) return null;
  let ws = m[1] as string;
  try { ws = decodeURIComponent(ws); } catch { /* keep as is */ }
  return { ws, rest: m[2] ?? "" };
}
