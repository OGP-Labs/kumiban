// SPDX-License-Identifier: FSL-1.1-MIT
// The description editor's toolbar and shortcuts (SPEC "Card description", prototype mdApply): wraps the selection or
// rewrites the selected lines, and says where the selection goes next. Pure, so it is unit-tested.
export type MdFormat = "h" | "bold" | "ital" | "strike" | "ul" | "ol" | "task" | "link" | "code" | "quote" | "hr";
export interface MdEdit { value: string; start: number; end: number }

export function mdFormat(v: string, s: number, e: number, k: MdFormat): MdEdit {
  const sel = v.slice(s, e);
  const put = (text: string, from: number, to: number) => v.slice(0, from) + text + v.slice(to);
  // wrap the selection; with nothing selected, insert a placeholder and select it
  const wrap = (a: string, b: string, ph: string): MdEdit => {
    const txt = sel || ph, value = put(a + txt + b, s, e);
    return sel ? { value, start: s + a.length + txt.length + b.length, end: s + a.length + txt.length + b.length } : { value, start: s + a.length, end: s + a.length + txt.length };
  };
  // apply fn to every line the selection touches (a second press takes the prefix off again)
  const lines = (fn: (l: string, i: number) => string): MdEdit => {
    const ls = v.lastIndexOf("\n", s - 1) + 1, le = v.indexOf("\n", e), end = le < 0 ? v.length : le;
    const block = v.slice(ls, end).split("\n").map(fn).join("\n"), value = put(block, ls, end);
    return s === e ? { value, start: ls + block.length, end: ls + block.length } : { value, start: ls, end: ls + block.length };
  };
  switch (k) {
    case "bold": return wrap("**", "**", "bold text");
    case "ital": return wrap("*", "*", "italic text");
    case "strike": return wrap("~~", "~~", "text");
    case "code": return sel.includes("\n") ? wrap("```\n", "\n```", "code") : wrap("`", "`", "code");
    case "link": { const txt = sel || "link text", p = s + txt.length + 3; return { value: put(`[${txt}](https://)`, s, e), start: p, end: p + 8 }; }
    case "h": return lines((l) => (/^### /.test(l) ? l.replace(/^### /, "") : /^## /.test(l) ? l.replace(/^## /, "### ") : /^# /.test(l) ? l.replace(/^# /, "## ") : `# ${l}`));
    case "ul": return lines((l) => (/^- (?!\[)/.test(l) ? l.slice(2) : `- ${l.replace(/^(\d+[.)]|- \[[ x]\]) /, "")}`));
    case "ol": { let n = 0; return lines((l) => (/^\d+[.)] /.test(l) ? l.replace(/^\d+[.)] /, "") : `${++n}. ${l.replace(/^- (\[[ x]\] )?/, "")}`)); }
    case "task": return lines((l) => (/^- \[[ x]\] /.test(l) ? l.replace(/^- \[[ x]\] /, "") : `- [ ] ${l.replace(/^(- |\d+[.)] )/, "")}`));
    case "quote": return lines((l) => (/^> /.test(l) ? l.slice(2) : `> ${l}`));
    case "hr": { const pre = s && v[s - 1] !== "\n" ? "\n" : "", ins = `${pre}\n---\n`; return { value: put(ins, s, e), start: s + ins.length, end: s + ins.length }; }
  }
}
