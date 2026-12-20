// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.5: is a wake reaching the session? Without channels the bridge hands each wake line to the plugin's monitor
// (`kumiban.ts watch`), and Claude Code turns each line the monitor prints into a notification that wakes the session.
// A Claude Code build without plugin monitors, or one that runs the watcher as a background shell, keeps those lines in
// a log instead, and nothing tells anyone. Claude Code exposes no signal that says which one it did, so the bridge
// watches the one thing it does see: every tool call Claude makes passes through it. A woken session calls a tool
// (read_messages, list_memories) within moments; when MISSES wakes in a row get no tool call within ACK_MS each, the
// wakes aren't arriving. Then it tells the user once per bridge: a note file that the plugin's UserPromptSubmit hook
// (`kumiban.ts prompt-check`) shows as a message the next time the user types, and a line in the MCP log.
import fs from "node:fs";
import path from "node:path";
import { runDir } from "./handoff.ts";
import { realClock, type Clock } from "./wake.ts";

export const ACK_MS = 5 * 60e3;
export const MISSES = 2;

export const STUCK_TEXT = "Kumiban: push isn't reaching this session. Kumiban's alerts went unanswered, which happens when this Claude Code version doesn't run the plugin's monitor (it shows the Kumiban watcher as a background shell, or not at all). Update Claude Code and restart it. Until then, Claude hears Kumiban news only on its next Kumiban call.";

// one wake waits for a tool call at a time; any tool call clears it and starts the count over
export class DeliveryCheck {
  private misses = 0;
  private timer: unknown = null;
  private told = false;
  private readonly clock: Clock;
  private readonly onStuck: () => void;
  private readonly ackMs: number;
  private readonly limit: number;
  constructor(onStuck: () => void, clock: Clock = realClock, ackMs = ACK_MS, misses = MISSES) {
    this.onStuck = onStuck; this.clock = clock; this.ackMs = ackMs; this.limit = misses;
  }
  // a wake line went to the watcher
  wakeSent() {
    if (this.told || this.timer !== null) return;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (++this.misses < this.limit || this.told) return;
      this.told = true;
      this.onStuck();
    }, this.ackMs);
  }
  // Claude called a tool: the session is awake
  toolCall() {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.misses = 0;
  }
  get stuck() { return this.told; }
  stop() { if (this.timer !== null) this.clock.clearTimeout(this.timer); this.timer = null; }
}

export const notePath = (configDir: string, pid: number) => path.join(runDir(configDir), `${pid}.push-check`);

// the bridge's side: leave the note for the hook (0600, in the 0700 run folder)
export function writeNote(configDir: string, pid: number, text = STUCK_TEXT) {
  const file = notePath(configDir, pid);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function removeNote(configDir: string, pid: number) {
  try { fs.rmSync(notePath(configDir, pid), { force: true }); } catch { /* already gone */ }
}

// the hook's side: the hook output that shows the note to the user once, or "" when there is none. Claude Code shows a
// hook's top-level `systemMessage` to the user; it doesn't go to Claude.
export function takeNote(configDir: string, pid: number): string {
  const file = notePath(configDir, pid);
  let text: string;
  try { text = fs.readFileSync(file, "utf8").trim(); } catch { return ""; }
  removeNote(configDir, pid);
  return text ? JSON.stringify({ systemMessage: text.slice(0, 1000) }) : "";
}
