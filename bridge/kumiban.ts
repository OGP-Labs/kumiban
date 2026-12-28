#!/usr/bin/env node
// SPDX-License-Identifier: FSL-1.1-MIT
// The Kumiban bridge for Claude Code. Node 24 runs this TypeScript directly (type stripping); no build, no packages.
//   node kumiban.ts            the stdio MCP server (the plugin's MCP server entry)
//   node kumiban.ts watch      prints one line per wake for this Claude Code process (the plugin's monitor); exits
//                              with that process, and one watcher per process (1.8.1)
//   node kumiban.ts logout     signs this machine out of KUMIBAN_URL
//   node kumiban.ts session-start   the plugin's SessionStart hook: notes which conversation this Claude Code process is in
//   node kumiban.ts prompt-check    the plugin's UserPromptSubmit hook: shows the user, once, that wakes aren't arriving
//   node kumiban.ts usage-report    the plugin's Stop and SessionEnd hooks: hands the conversation's transcript to the bridge,
//                                   which sends its token usage to Kumiban (lib/usage.ts); prints nothing, never fails
//   node kumiban.ts inbox --brief [--as <shape>] [--repo <owner/name>]   one line of what's new (KUMIBAN_TOKEN), for
//                                   other agents' hooks; prints nothing when nothing is new
// KUMIBAN_URL (default https://kumiban.com) picks the Kumiban; KUMIBAN_PUSH=channel|monitor overrides how wakes are
// delivered; KUMIBAN_CONFIG_DIR moves ~/.config/kumiban. See README.md.
import path from "node:path";
import readline from "node:readline";
import { Auth, CredentialStore, configDir, listenLoopback, normBase, openBrowser, pidAlive } from "./lib/auth.ts";
import { HelloStore, processStart, readConversation, writeConversation } from "./lib/conversation.ts";
import { DeliveryCheck, STUCK_TEXT, removeNote, takeNote, writeNote } from "./lib/delivery.ts";
import { InboxError, SHAPES, briefLine, gitRemote, peek, shaped, stopAgain, tokenFile, type Shape } from "./lib/inbox.ts";
import { Broadcaster, claimWatcher, claudePid, ownsWatcher, printMode, ps, pushMode, releaseWatcher, watch, watcherAlive } from "./lib/handoff.ts";
import { Proxy } from "./lib/proxy.ts";
import { Remote, type Json } from "./lib/remote.ts";
import { Coalescer, wakeMeta, wakeText } from "./lib/wake.ts";
import { UsageReporter, handToBridge, hookNote, readHookInput, usageSocketPath } from "./lib/usage.ts";

const log = (line: string) => process.stderr.write(line + "\n");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const env = process.env;
const dir = configDir(env);

function base() {
  const raw = normBase(env.KUMIBAN_URL || "https://kumiban.com");
  let u: URL;
  try { u = new URL(raw); } catch { log(`Kumiban: KUMIBAN_URL is not an address: ${raw}`); process.exit(2); }
  if (u.protocol !== "https:" && u.protocol !== "http:") { log("Kumiban: KUMIBAN_URL must start with https://"); process.exit(2); }
  return raw;
}

function auth(b: string) {
  return new Auth(b, { fetch: (i, init) => fetch(i, init), store: new CredentialStore(dir), listen: listenLoopback, openBrowser, log, now: () => Date.now(), pid: process.pid, alive: pidAlive, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
}

async function serve() {
  const b = base();
  const a = auth(b);
  const remote = new Remote(b, { fetch: (i, init) => fetch(i, init), auth: a, sleep, now: () => Date.now(), log });
  const owner = claudePid(process.ppid);
  const args = ps(owner, "args");
  const mode = pushMode(env, args);
  let broadcaster: Broadcaster | null = null;
  if (mode === "monitor") {
    try { broadcaster = new Broadcaster(dir, owner); await broadcaster.listen(); }
    catch (e) { log(`Kumiban: no monitor hand-off (${e instanceof Error ? e.message : "error"}); wakes won't reach this session.`); broadcaster = null; }
  }
  const send = (m: Json) => { process.stdout.write(JSON.stringify(m) + "\n"); };
  // 1.22.5: wakes the watcher should have turned into notifications but that no tool call followed (delivery.ts)
  const check = mode === "monitor" && !printMode(args) ? new DeliveryCheck(() => {
    log(STUCK_TEXT);
    try { writeNote(dir, owner); } catch { /* the log line still says it */ }
  }) : null;
  const wakes = new Coalescer((w) => {
    if (mode === "channel") send({ jsonrpc: "2.0", method: "notifications/claude/channel", params: { content: wakeText(w), meta: wakeMeta(w) } });
    else { broadcaster?.send(wakeText(w)); check?.wakeSent(); }
  });
  const started = processStart(owner);
  const proxy = new Proxy({ remote, mode, send, onWake: (w) => wakes.add(w), onToolCall: () => check?.toolCall(), log, sleep, conversation: () => readConversation(dir, owner, started), hellos: new HelloStore(dir, b) });
  // 1.24.0: token usage from the Stop and SessionEnd hooks, sent on this session (lib/usage.ts)
  const usage = new UsageReporter({ send: (args) => proxy.reportUsage(args), now: () => Date.now(), log });
  try { await usage.listen(dir, owner); } catch (e) { log(`Kumiban: usage reports off (${e instanceof Error ? e.message : "error"}).`); }

  let ending = false;
  const end = async () => {
    if (ending) return;
    ending = true;
    wakes.stop();
    check?.stop();
    if (check?.stuck) removeNote(dir, owner);
    broadcaster?.close();
    await Promise.race([usage.flushAll(), sleep(2e3)]);
    usage.close();
    await Promise.race([proxy.close(), sleep(3e3)]);
    process.exit(0);
  };
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: unknown;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return; }
    const all = Array.isArray(msg) ? msg : [msg];
    for (const m of all) if (m && typeof m === "object") void proxy.handle(m as Json);
  });
  rl.on("close", () => void end());
  process.on("SIGTERM", () => void end());
  process.on("SIGINT", () => void end());
}

// 1.22.5: other agents' hooks (lib/inbox.ts); exit 0 and no output when nothing is new, 1 with a line on stderr on error
async function inbox(argv: string[]) {
  const opt = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] ?? null : null; };
  const shape = (opt("--as") ?? "text") as Shape;
  if (!SHAPES.includes(shape)) { log(`Kumiban: --as is one of ${SHAPES.join(", ")}`); process.exit(2); }
  const token = env.KUMIBAN_TOKEN || tokenFile(dir);
  if (!token) { log(`Kumiban: set KUMIBAN_TOKEN, or save the agent's token in ${path.join(dir, "token")} (connect the agent with a token: Use a token instead).`); process.exit(1); }
  if (shape === "codex-stop" || shape === "cursor-stop") {
    let input = "";
    if (!process.stdin.isTTY) for await (const chunk of process.stdin) input += String(chunk);
    if (stopAgain(input)) return;
  }
  try {
    const p = await peek({ base: base(), token, repo: opt("--repo") ?? gitRemote(process.cwd()), fetch: (i, init) => fetch(i, init) });
    const out = shaped(briefLine(p), shape);
    if (out) process.stdout.write(out + "\n");
  } catch (e) {
    log(e instanceof InboxError ? e.message : `Kumiban: can't be reached (${e instanceof Error ? e.message : "error"}).`);
    process.exit(1);
  }
}

// 1.8.1: the plugin's monitor exits with its session: when its parent goes (it is re-parented), when the Claude Code
// process is gone, when Claude Code stops reading its output, or when a newer watcher for the same process takes over
async function watchSession() {
  const startPpid = process.ppid, owner = claudePid(startPpid), self = process.pid;
  // no lock (the config folder can't be written): run without the takeover rather than not at all
  let locked = true;
  try { claimWatcher(dir, owner, self); } catch { locked = false; }
  const quit = () => { if (locked) releaseWatcher(dir, owner, self); process.exit(0); };
  process.stdout.on("error", quit);
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, quit);
  const alive = () => watcherAlive({ startPpid, ppid: () => process.ppid, owner, alive: pidAlive, owns: () => !locked || ownsWatcher(dir, owner, self) });
  await watch({ configDir: dir, ppid: startPpid, out: (line) => process.stdout.write(line + "\n"), alive });
  quit();
}

async function main() {
  const cmd = process.argv[2] ?? "serve";
  if (cmd === "serve") return serve();
  if (cmd === "watch") return watchSession();
  // prints nothing: a SessionStart hook's output would become part of the conversation
  if (cmd === "session-start") {
    let input = "";
    for await (const chunk of process.stdin) input += String(chunk);
    try {
      const id = (JSON.parse(input) as { session_id?: unknown }).session_id;
      if (typeof id === "string") writeConversation(dir, claudePid(process.ppid), id, pidAlive);
    } catch { /* never fail a session start */ }
    return;
  }
  // prints the note as hook JSON once, or nothing
  if (cmd === "prompt-check") {
    try { const out = takeNote(dir, claudePid(process.ppid)); if (out) process.stdout.write(out + "\n"); } catch { /* never fail a prompt */ }
    return;
  }
  // prints nothing and always exits 0: hands the hook's input to the bridge and returns within about a second
  if (cmd === "usage-report") {
    try {
      const n = hookNote(await readHookInput(process.stdin));
      if (n) await handToBridge(usageSocketPath(dir, claudePid(process.ppid)), n);
    } catch { /* never slow or fail the session */ }
    return;
  }
  if (cmd === "inbox") return inbox(process.argv.slice(3));
  if (cmd === "logout") {
    const b = base();
    const had = await auth(b).signOut();
    log(had ? `Signed out of ${b} on this machine.` : `Not signed in to ${b} on this machine.`);
    return;
  }
  log("Usage: kumiban.ts [serve | watch | logout | session-start | prompt-check | usage-report | inbox --brief [--as <shape>] [--repo <owner/name>]]");
  process.exit(2);
}

main().catch((e: unknown) => { log(`Kumiban: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
