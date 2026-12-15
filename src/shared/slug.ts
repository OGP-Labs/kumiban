// SPDX-License-Identifier: FSL-1.1-MIT
// The readable part of an address (1.2.0): "Claude Code · Ana" -> "claude-code-ana". Shared by server and web.
export function slugify(name: string, fallback = "board"): string {
  const s = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return s || fallback;
}
// one slug per item, numbered on a clash in the given order (oldest first): claude-code-ana, claude-code-ana-2
export function uniqueSlugs<T extends { id: string; name: string }>(items: T[], fallback = "agent"): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  for (const x of items) {
    const base = slugify(x.name, fallback);
    let s = base, n = 1;
    while (used.has(s)) s = `${base}-${++n}`;
    used.add(s); out.set(x.id, s);
  }
  return out;
}
