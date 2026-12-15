// SPDX-License-Identifier: FSL-1.1-MIT
// A linked repository (SPEC "Sessions, repositories and boards"): a git remote or owner/name becomes "owner/name",
// lower-case; null when it isn't one. Shared by the server (hello, board links) and the web app's repository picker.
export function normRepo(v: unknown): string | null {
  let s = String(v ?? "").trim();
  if (!s || s.length > 300) return null;
  s = s.replace(/^git\+/, "").replace(/^[a-z]+:\/\/(?:[^@/]+@)?[^/]+\//i, "").replace(/^[^@\s]+@[^:\s]+:/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  const parts = s.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const r = parts.slice(-2).join("/").toLowerCase();
  return /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(r) ? r : null;
}
