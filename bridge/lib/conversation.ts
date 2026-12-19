// SPDX-License-Identifier: FSL-1.1-MIT
// Which Claude Code conversation the bridge serves, and the hello it said, so a new Kumiban session can say it again.
// Claude Code doesn't tell an MCP server its conversation; the plugin's SessionStart hook (`kumiban.ts session-start`)
// gets the conversation id on stdin and writes it to <config dir>/run/<Claude Code pid>.conversation. The bridge reads
// that file (only when it is newer than the Claude Code process, so a reused pid never counts) and keeps each
// conversation's last hello in <config dir>/hellos/<hash>.json. Without a conversation id the bridge never says hello
// on its own: two conversations in one folder must never resume each other's session.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ps, runDir, type Ps } from "./handoff.ts";

const SAFE = /^[A-Za-z0-9_-]{1,128}$/;
const KEEP_MS = 30 * 86400e3;

export const conversationPath = (configDir: string, pid: number) => path.join(runDir(configDir), `${pid}.conversation`);

// when the process started (ms), or null when ps can't say
export function processStart(pid: number, look: Ps = ps): number | null {
  const t = Date.parse(look(pid, "lstart") ?? "");
  return Number.isFinite(t) ? t : null;
}

function writePrivate(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.chmodSync(path.dirname(file), 0o700);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// the hook's side: the conversation this Claude Code process is in now (new on startup, /clear, a fork; the same on a
// resume or a compaction). Files of Claude Code processes that are gone are removed.
export function writeConversation(configDir: string, pid: number, id: string, alive: (pid: number) => boolean) {
  if (!SAFE.test(id)) return false;
  writePrivate(conversationPath(configDir, pid), id);
  try {
    for (const f of fs.readdirSync(runDir(configDir))) {
      const m = /^(\d+)\.conversation$/.exec(f);
      if (m && Number(m[1]) !== pid && !alive(Number(m[1]))) fs.rmSync(path.join(runDir(configDir), f), { force: true });
    }
  } catch { /* best effort */ }
  return true;
}

// the bridge's side: this Claude Code process's conversation, or null when unknown
export function readConversation(configDir: string, pid: number, started: number | null): string | null {
  try {
    const file = conversationPath(configDir, pid);
    // written before this process started: another process that had the same pid
    if (started !== null && fs.statSync(file).mtimeMs < started - 2e3) return null;
    const id = fs.readFileSync(file, "utf8").trim();
    return SAFE.test(id) ? id : null;
  } catch { return null; }
}

// what a hello said, minus what the bridge adds or what only fits once
export interface HelloArgs { repo: string; branch?: string; cwd?: string; task?: string; board_id?: string }
export interface Said { args: HelloArgs; session: string }

export function helloArgs(raw: unknown): HelloArgs | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.repo !== "string" || !a.repo.trim()) return null;
  const out: HelloArgs = { repo: a.repo };
  for (const k of ["branch", "cwd", "task", "board_id"] as const) if (typeof a[k] === "string" && a[k]) out[k] = a[k] as string;
  return out;
}

// each conversation's last hello, per Kumiban address
export class HelloStore {
  private readonly dir: string;
  private readonly base: string;
  constructor(configDir: string, base: string) { this.dir = path.join(configDir, "hellos"); this.base = base; }
  private file(conversation: string) { return path.join(this.dir, crypto.createHash("sha256").update(`${this.base}\0${conversation}`).digest("hex").slice(0, 32) + ".json"); }
  load(conversation: string): Said | null {
    try {
      const j = JSON.parse(fs.readFileSync(this.file(conversation), "utf8")) as { args?: unknown; session?: unknown };
      const args = helloArgs(j.args);
      return args && typeof j.session === "string" && SAFE.test(j.session) ? { args, session: j.session } : null;
    } catch { return null; }
  }
  save(conversation: string, said: Said, now = Date.now()) {
    try {
      writePrivate(this.file(conversation), JSON.stringify(said));
      for (const f of fs.readdirSync(this.dir)) {
        const p = path.join(this.dir, f);
        if (f.endsWith(".json") && now - fs.statSync(p).mtimeMs > KEEP_MS) fs.rmSync(p, { force: true });
      }
    } catch { /* best effort: the next hello tries again */ }
  }
}
