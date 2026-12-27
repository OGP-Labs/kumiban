// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.0: the conversation's token usage, sent to Kumiban with report_usage (kept on hosted Pro workspaces only).
// - The plugin's Stop and SessionEnd hooks run `kumiban.ts usage-report`. It reads the hook's input (session_id,
//   transcript_path, hook_event_name, effort) and hands it to this Claude Code process's bridge over a local socket
//   <config dir>/run/<pid>.usage.sock, then exits: the hook never reads the transcript and never waits on the network.
// - The bridge sums the transcript and sends running totals on its own Kumiban session, so the usage counts for the
//   card that session is working on. At most once every few minutes while the conversation goes on, at once when it
//   ends, and only when something changed.
// - What it reads (Claude Code's transcript, one JSON object per line): each assistant message's `message.model` and
//   `message.usage` (input_tokens, output_tokens, cache_creation_input_tokens with its 1-hour part
//   cache_creation.ephemeral_1h_input_tokens, cache_read_input_tokens), counted once per message id; its `tool_use`
//   content blocks are tool calls. Subagents keep their own transcripts in <transcript without .jsonl>/subagents/
//   agent-*.jsonl: each file is one subagent and its tokens count too. Older transcripts keep subagent lines in the
//   main file (isSidechain, agentId). Subagents = distinct agent ids from both.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { runDir } from "./handoff.ts";

export const usageSocketPath = (configDir: string, pid: number) => path.join(runDir(configDir), `${pid}.usage.sock`);
export const REPORT_GAP_MS = 5 * 60e3;
const HOOK_INPUT_MAX = 1 << 20;

export interface ModelTotals { model: string; input_tokens: number; output_tokens: number; cache_write_tokens: number; cache_write_1h_tokens: number; cache_read_tokens: number }
export interface Usage { models: ModelTotals[]; tool_calls: number; subagents: number }
export interface HookNote { session_id: string; transcript_path: string; event: string; effort: string | null }

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

// what a hook's stdin says, or null when it isn't a hook input we can use
export function hookNote(raw: string): HookNote | null {
  let j: Record<string, unknown>;
  try { j = JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const sid = j.session_id, tp = j.transcript_path, ev = j.hook_event_name;
  if (typeof sid !== "string" || !sid || sid.length > 200 || typeof tp !== "string" || !tp) return null;
  const e = j.effort as { level?: unknown } | string | undefined;
  const effort = typeof e === "string" ? e : e && typeof e === "object" && typeof e.level === "string" ? e.level : null;
  return { session_id: sid, transcript_path: tp, event: typeof ev === "string" ? ev : "", effort: effort ? effort.slice(0, 20) : null };
}

// one transcript file into the running sums (seen: message ids already counted)
async function addFile(file: string, by: Map<string, ModelTotals>, seen: Set<string>, sidechains: Set<string>, acc: { tools: number }) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes("\"assistant\"")) continue;
    let o: { type?: unknown; isSidechain?: unknown; agentId?: unknown; requestId?: unknown; uuid?: unknown; message?: { id?: unknown; model?: unknown; usage?: Record<string, unknown>; content?: unknown } };
    try { o = JSON.parse(line); } catch { continue; }
    if (o.type !== "assistant" || !o.message || typeof o.message !== "object") continue;
    const m = o.message;
    if (o.isSidechain === true && typeof o.agentId === "string") sidechains.add(o.agentId);
    // a message with several content blocks is written as several lines with the same id and usage
    const key = typeof m.id === "string" ? m.id : typeof o.requestId === "string" ? o.requestId : typeof o.uuid === "string" ? o.uuid : null;
    if (Array.isArray(m.content)) for (const c of m.content) if (c && typeof c === "object" && (c as { type?: unknown }).type === "tool_use") acc.tools++;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    const model = typeof m.model === "string" ? m.model : "";
    const u = m.usage;
    if (!model || model.startsWith("<") || !u || typeof u !== "object") continue; // "<synthetic>": no API call
    const t = by.get(model) ?? { model, input_tokens: 0, output_tokens: 0, cache_write_tokens: 0, cache_write_1h_tokens: 0, cache_read_tokens: 0 };
    t.input_tokens += num(u.input_tokens);
    t.output_tokens += num(u.output_tokens);
    t.cache_write_tokens += num(u.cache_creation_input_tokens);
    t.cache_write_1h_tokens += num((u.cache_creation as { ephemeral_1h_input_tokens?: unknown } | undefined)?.ephemeral_1h_input_tokens);
    t.cache_read_tokens += num(u.cache_read_input_tokens);
    by.set(model, t);
  }
}

// the conversation's totals so far: the main transcript and every subagent's
export async function sumTranscript(transcript: string): Promise<Usage> {
  const by = new Map<string, ModelTotals>(), seen = new Set<string>(), sidechains = new Set<string>(), acc = { tools: 0 };
  // usage repeats on every line of a message (counted once by id); each line carries its own content blocks, so tool_use
  // blocks are counted per line
  await addFile(transcript, by, seen, sidechains, acc);
  const sub = path.join(transcript.replace(/\.jsonl$/, ""), "subagents");
  let files: string[] = [];
  try { files = fs.readdirSync(sub).filter((f) => /^agent-.+\.jsonl$/.test(f)); } catch { /* no subagents */ }
  for (const f of files) { sidechains.add(f.slice(6, -6)); await addFile(path.join(sub, f), by, seen, sidechains, acc); }
  const models = [...by.values()].filter((t) => t.input_tokens || t.output_tokens || t.cache_write_tokens || t.cache_read_tokens).sort((a, b) => a.model.localeCompare(b.model));
  return { models: models.slice(0, 20), tool_calls: acc.tools, subagents: sidechains.size };
}

// the hook's side: hand the note to the bridge of the Claude Code process above us. Resolves either way, within ~1 s.
export function handToBridge(sock: string, note: HookNote, connect: (p: string) => net.Socket = (p) => net.createConnection(p)): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const end = (ok: boolean) => { if (done) return; done = true; clearTimeout(timer); s.destroy(); resolve(ok); };
    const s = connect(sock);
    const timer = setTimeout(() => end(false), 1000);
    s.on("error", () => end(false));
    s.on("connect", () => s.end(JSON.stringify(note) + "\n", () => end(true)));
  });
}

export async function readHookInput(stdin: NodeJS.ReadableStream): Promise<string> {
  let input = "";
  for await (const chunk of stdin) { input += String(chunk); if (input.length > HOOK_INPUT_MAX) return ""; }
  return input;
}

export interface ReporterDeps {
  send(args: Record<string, unknown>): Promise<boolean>; // report_usage on the bridge's Kumiban session; true when Kumiban took it
  sum?(transcript: string): Promise<Usage>;
  now(): number;
  gapMs?: number;
  log?(line: string): void;
}

// the bridge's side: the latest note per conversation, sent when due
export class UsageReporter {
  private readonly d: ReporterDeps;
  private readonly convs = new Map<string, { note: HookNote; sentKey: string | null; sentAt: number | null; timer: ReturnType<typeof setTimeout> | null; busy: Promise<void> | null }>();
  private server: net.Server | null = null;
  private path: string | null = null;
  constructor(d: ReporterDeps) { this.d = d; }

  // a hook said a turn or the conversation ended
  note(n: HookNote): Promise<void> {
    const c = this.convs.get(n.session_id) ?? { note: n, sentKey: null, sentAt: null, timer: null, busy: null };
    c.note = n;
    this.convs.set(n.session_id, c);
    const gap = this.d.gapMs ?? REPORT_GAP_MS;
    const wait = c.sentAt === null ? 0 : c.sentAt + gap - this.d.now();
    if (n.event === "SessionEnd" || wait <= 0) return this.flush(n.session_id);
    if (!c.timer) { c.timer = setTimeout(() => { c.timer = null; void this.flush(n.session_id); }, wait); c.timer.unref?.(); }
    return Promise.resolve();
  }

  flush(id: string): Promise<void> {
    const c = this.convs.get(id);
    if (!c) return Promise.resolve();
    if (c.timer) { clearTimeout(c.timer); c.timer = null; }
    const run = async () => {
      const u = await (this.d.sum ?? sumTranscript)(c.note.transcript_path);
      if (!u.models.length) return;
      const key = JSON.stringify(u);
      if (key === c.sentKey) return;
      const ok = await this.d.send({ run: id, models: u.models, tool_calls: u.tool_calls, subagents: u.subagents, ...(c.note.effort ? { effort: c.note.effort } : {}) });
      if (ok) { c.sentKey = key; c.sentAt = this.d.now(); }
    };
    const p = (c.busy ?? Promise.resolve()).then(run).catch((e: unknown) => { this.d.log?.(`Kumiban: usage report skipped (${e instanceof Error ? e.message : "error"}).`); });
    c.busy = p;
    return p;
  }

  // the bridge is closing: send what is pending
  async flushAll() { await Promise.all([...this.convs.keys()].map((id) => this.flush(id))); }

  listen(configDir: string, pid: number): Promise<void> {
    const dir = runDir(configDir);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const p = usageSocketPath(configDir, pid);
    try { fs.unlinkSync(p); } catch { /* none left over */ }
    const srv = net.createServer((s) => {
      let buf = "";
      s.setEncoding("utf8");
      s.on("data", (chunk: string) => { buf += chunk; if (buf.length > HOOK_INPUT_MAX) s.destroy(); });
      s.on("end", () => { const n = hookNote(buf.trim()); if (n) void this.note(n); });
      s.on("error", () => {});
    });
    this.server = srv;
    this.path = p;
    return new Promise((resolve, reject) => {
      srv.once("error", reject);
      const old = process.umask(0o177);
      try { srv.listen(p, () => { try { fs.chmodSync(p, 0o600); } catch { /* raced with close */ } resolve(); }); }
      finally { process.umask(old); }
    });
  }

  close() {
    for (const c of this.convs.values()) if (c.timer) clearTimeout(c.timer);
    this.server?.close();
    if (this.path) try { fs.unlinkSync(this.path); } catch { /* already gone */ }
  }
}
