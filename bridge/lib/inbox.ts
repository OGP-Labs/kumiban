// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.5: `kumiban.ts inbox --brief`, for hooks in agents that Kumiban can't wake (Codex, Cursor, Gemini CLI). It asks
// GET /api/v1/inbox?peek=1 (SPEC §6.3 "Peek"), which takes nothing, so the agent's own read_messages still gets every
// item, and prints one short line built from counts, kinds and names only (never what anyone wrote). Nothing new:
// prints nothing and exits 0, so a hook stays quiet. The agent's token comes from KUMIBAN_TOKEN, else <config dir>/token; `repo` (from
// --repo or the folder's git remote) picks the agent's open session for that repository.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Fetch } from "./auth.ts";

export interface Peek {
  count: number;
  direct_messages: { from: string }[];
  decisions: { ref: string | null }[];
  mentions: unknown[];
  decision_comments: unknown[];
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `${one}` : `${n} ${many}`);

// "Kumiban: 3 new: 2 chat messages (from Ana), an answer to D-12. Call read_messages." or "" when nothing is new
export function briefLine(p: Peek): string {
  if (!p.count) return "";
  const parts: string[] = [];
  const dm = p.direct_messages.length;
  if (dm) {
    const from = [...new Set(p.direct_messages.map((m) => m.from))].slice(0, 3).join(", ");
    parts.push(`${plural(dm, "a chat message", "chat messages")}${from ? ` (from ${from})` : ""}`);
  }
  const ans = p.decisions.length;
  if (ans) {
    const refs = p.decisions.map((d) => d.ref).filter((r): r is string => !!r).slice(0, 3).join(", ");
    parts.push(`${plural(ans, "an answer", "answers")} to your question${ans === 1 ? "" : "s"}${refs ? ` (${refs})` : ""}`);
  }
  if (p.decision_comments.length) parts.push(plural(p.decision_comments.length, "a comment on your question", "comments on your questions"));
  if (p.mentions.length) parts.push(plural(p.mentions.length, "a mention", "mentions"));
  return `Kumiban: ${p.count} new: ${parts.join(", ")}. Call read_messages.`;
}

// what a client's hook expects on stdout. `text`: plain (Codex UserPromptSubmit and SessionStart add it as context);
// the others are each client's JSON. An empty line prints nothing in every shape.
export const SHAPES = ["text", "codex-stop", "cursor-session-start", "cursor-stop", "gemini"] as const;
export type Shape = (typeof SHAPES)[number];
export function shaped(line: string, shape: Shape): string {
  if (!line) return "";
  switch (shape) {
    case "text": return line;
    case "codex-stop": return JSON.stringify({ decision: "block", reason: line });
    case "cursor-session-start": return JSON.stringify({ additional_context: line });
    case "cursor-stop": return JSON.stringify({ followup_message: line });
    case "gemini": return JSON.stringify({ hookSpecificOutput: { hookEventName: "BeforeAgent", additionalContext: line } });
  }
}

// a Stop hook that already continued the turn once says so on stdin; then stay quiet, so the agent can stop
export function stopAgain(stdin: string): boolean {
  try {
    const j = JSON.parse(stdin) as { stop_hook_active?: unknown; loop_count?: unknown };
    return j.stop_hook_active === true || (typeof j.loop_count === "number" && j.loop_count > 0);
  } catch { return false; }
}

export function gitRemote(cwd: string): string | null {
  try { return execFileSync("git", ["remote", "get-url", "origin"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || null; }
  catch { return null; }
}

// for hooks whose environment doesn't carry KUMIBAN_TOKEN (an app started from the Dock, a sanitised hook
// environment): <config dir>/token, one line, readable by its owner only
export function tokenFile(configDir: string): string | null {
  const file = path.join(configDir, "token");
  try {
    if ((fs.statSync(file).mode & 0o077) !== 0) return null; // others can read it: don't use it
    return fs.readFileSync(file, "utf8").trim() || null;
  } catch { return null; }
}

export class InboxError extends Error {}

export async function peek(o: { base: string; token: string; repo: string | null; fetch: Fetch }): Promise<Peek> {
  const u = new URL(`${o.base.replace(/\/+$/, "")}/api/v1/inbox`);
  u.searchParams.set("peek", "1");
  if (o.repo) u.searchParams.set("repo", o.repo);
  const r = await o.fetch(u.toString(), { headers: { authorization: `Bearer ${o.token}`, accept: "application/json" }, signal: AbortSignal.timeout(10e3) });
  if (r.status === 401) throw new InboxError("Kumiban: KUMIBAN_TOKEN was refused (missing, expired or revoked).");
  if (!r.ok) throw new InboxError(`Kumiban: the inbox check failed (HTTP ${r.status}).`);
  const j = await r.json() as Partial<Peek>;
  return { count: Number(j.count) || 0, direct_messages: j.direct_messages ?? [], decisions: j.decisions ?? [], mentions: j.mentions ?? [], decision_comments: j.decision_comments ?? [] };
}
