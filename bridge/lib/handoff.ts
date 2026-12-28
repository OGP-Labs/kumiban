// SPDX-License-Identifier: FSL-1.1-MIT
// How a wake reaches Claude Code when channels aren't on: the proxy (the plugin's MCP server) listens on a unix socket
// <config dir>/run/<Claude Code pid>.sock, and the plugin's monitor (`kumiban.ts watch`), started by the same Claude
// Code process, finds it by walking up its own parent processes and prints each line it receives. Local only: the
// directory is 0700 and the socket 0600, so no other user can connect. Also here: telling whether this Claude Code
// process opted the bridge in as a channel.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export type PushMode = "channel" | "monitor";

export const runDir = (configDir: string) => path.join(configDir, "run");
export const socketPath = (configDir: string, pid: number) => path.join(runDir(configDir), `${pid}.sock`);

// ps works on macOS and Linux; on anything else the lookups return null and the bridge falls back gracefully
export type Ps = (pid: number, field: "ppid" | "args" | "lstart") => string | null;
export const ps: Ps = (pid, field) => {
  try { return execFileSync("ps", ["-ww", "-o", `${field}=`, "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || null; }
  catch { return null; }
};

const SHELL = /^(?:\S*\/)?-?(?:sh|bash|zsh|dash|ksh|fish)(?:\s|$)/;

// The Claude Code process that started us: our parent, or its parent when Claude Code started us through a shell.
export function claudePid(ppid: number, look: Ps = ps): number {
  const args = look(ppid, "args");
  if (args && SHELL.test(args)) {
    const up = Number(look(ppid, "ppid"));
    if (Number.isInteger(up) && up > 1) return up;
  }
  return ppid;
}

// our ancestors, nearest first (at most 8), for the watcher to find the proxy's socket
export function ancestors(ppid: number, look: Ps = ps, max = 8): number[] {
  const out: number[] = [];
  let p = ppid;
  while (p > 1 && out.length < max && !out.includes(p)) {
    out.push(p);
    const up = Number(look(p, "ppid"));
    if (!Number.isInteger(up)) break;
    p = up;
  }
  return out;
}

// Channels are opted in per session on Claude Code's command line (`--channels plugin:kumiban@<marketplace>`, or
// `--dangerously-load-development-channels plugin:kumiban@<marketplace>` / `server:kumiban` while the feature is in
// research preview). An MCP server isn't told whether it was registered as a channel, so the bridge reads the flags
// of the Claude Code process. KUMIBAN_PUSH=channel|monitor overrides the guess.
export function pushMode(env: NodeJS.ProcessEnv, parentArgs: string | null): PushMode {
  const forced = env.KUMIBAN_PUSH;
  if (forced === "channel" || forced === "monitor") return forced;
  if (!parentArgs) return "monitor";
  const words = parentArgs.split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const m = /^--(channels|dangerously-load-development-channels)(?:=(.*))?$/.exec(w);
    if (!m) continue;
    // the flag's entries: after "=" or the following words up to the next flag
    const next = words.findIndex((x, j) => j > i && x.startsWith("-"));
    const entries = m[2] !== undefined ? [m[2]] : words.slice(i + 1, next < 0 ? undefined : next);
    if (entries.some((e) => /^plugin:kumiban@/.test(e) || e === "server:kumiban" || /^server:plugin:kumiban:/.test(e))) return "channel";
  }
  return "monitor";
}

// 1.22.5: `claude -p` / `--print` runs no monitors, so a wake there is never expected to wake anything
export function printMode(parentArgs: string | null): boolean {
  return !!parentArgs && parentArgs.split(/\s+/).some((w) => w === "-p" || w === "--print");
}

function ensureRunDir(configDir: string) {
  const dir = runDir(configDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(path.dirname(dir), 0o700);
  fs.chmodSync(dir, 0o700);
  return dir;
}

// the proxy's side: a socket that sends each line to every watcher connected to it
export class Broadcaster {
  readonly path: string;
  private readonly clients = new Set<net.Socket>();
  private server: net.Server | null = null;
  constructor(configDir: string, pid: number) { this.path = socketPath(configDir, pid); ensureRunDir(configDir); }
  listen(): Promise<void> {
    try { fs.unlinkSync(this.path); } catch { /* none left over */ }
    const srv = net.createServer((s) => {
      this.clients.add(s);
      s.on("close", () => this.clients.delete(s));
      s.on("error", () => this.clients.delete(s));
      s.on("data", () => {}); // watchers send nothing
    });
    this.server = srv;
    return new Promise((resolve, reject) => {
      srv.once("error", reject);
      // created with the umask cleared for the owner only, then chmod 0600 for good measure
      const old = process.umask(0o177);
      try { srv.listen(this.path, () => { try { fs.chmodSync(this.path, 0o600); } catch { /* raced with close */ } resolve(); }); }
      finally { process.umask(old); }
    });
  }
  send(line: string) {
    const one = line.replace(/[\r\n]+/g, " ") + "\n";
    for (const c of this.clients) if (!c.destroyed) c.write(one);
  }
  get watchers() { return this.clients.size; }
  close() {
    for (const c of this.clients) c.destroy();
    this.server?.close();
    try { fs.unlinkSync(this.path); } catch { /* already gone */ }
  }
}

// 1.8.1: one watcher per Claude Code process. <config dir>/run/<Claude Code pid>.watch holds the pid of the watcher that
// serves it; a newer watcher for the same process writes its own pid there, and the older one, seeing that, exits.
export const watcherPath = (configDir: string, pid: number) => path.join(runDir(configDir), `${pid}.watch`);
export function claimWatcher(configDir: string, owner: number, self: number) {
  ensureRunDir(configDir);
  fs.writeFileSync(watcherPath(configDir, owner), String(self), { mode: 0o600 });
}
export function ownsWatcher(configDir: string, owner: number, self: number): boolean {
  try { return Number(fs.readFileSync(watcherPath(configDir, owner), "utf8").trim()) === self; } catch { return false; }
}
export function releaseWatcher(configDir: string, owner: number, self: number) {
  try { if (ownsWatcher(configDir, owner, self)) fs.unlinkSync(watcherPath(configDir, owner)); } catch { /* already gone */ }
}
// 1.8.1: the watcher lives only as long as its session: its parent is the same process it started under (a dead parent
// re-parents it), the Claude Code process is alive, and no newer watcher took over
export function watcherAlive(o: { startPpid: number; ppid: () => number; owner: number; alive: (pid: number) => boolean; owns: () => boolean }): boolean {
  return o.ppid() === o.startPpid && o.alive(o.owner) && o.owns();
}

export const WATCH_CHECK_MS = 5e3;
// the watcher: find the socket of the Claude Code process above us, print each line, look again when it goes away.
// 1.8.1: it returns once alive() says its session is over (checked every 5 s, also while connected)
export async function watch(o: { configDir: string; ppid: number; out: (line: string) => void; look?: Ps; sleep?: (ms: number) => Promise<void>; connect?: (p: string) => net.Socket; exists?: (p: string) => boolean; stopped?: () => boolean; alive?: () => boolean; every?: (fn: () => void, ms: number) => () => void }) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const connect = o.connect ?? ((p: string) => net.createConnection(p));
  const exists = o.exists ?? ((p: string) => fs.existsSync(p));
  const alive = o.alive ?? (() => true);
  const every = o.every ?? ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); });
  const chain = ancestors(o.ppid, o.look ?? ps);
  while (!o.stopped?.() && alive()) {
    const p = chain.map((pid) => socketPath(o.configDir, pid)).find(exists);
    if (p) await new Promise<void>((resolve) => {
      let buf = "";
      const s = connect(p);
      const stop = every(() => { if (!alive()) s.destroy(); }, WATCH_CHECK_MS);
      const done = () => { stop(); resolve(); };
      s.setEncoding("utf8");
      s.on("data", (chunk: string) => {
        buf += chunk;
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) o.out(line); }
      });
      s.on("error", done);
      s.on("close", done);
    });
    if (o.stopped?.() || !alive()) break;
    await sleep(WATCH_CHECK_MS);
  }
}
