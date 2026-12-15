// SPDX-License-Identifier: FSL-1.1-MIT
// The stdio MCP server Claude Code talks to. It forwards initialize, tools, resources and prompts to Kumiban unchanged,
// with two additions: it declares the `claude/channel` capability (Claude Code channels reference) and it adds
// `push` to every hello call. Wakes on the remote session's event stream go to onWake.
import type { Json, Remote } from "./remote.ts";
import type { PushMode } from "./handoff.ts";
import { wakeOf, type Wake } from "./wake.ts";

// Protocol revisions the bridge speaks. Not 2026-07-28: Claude Code doesn't register a channel server that negotiates
// that revision (MCP docs, "Push messages with channels"), so the bridge stays on the earlier handshake.
export const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const FALLBACK_VERSION = "2025-06-18";
export const HELLO_TOOLS = new Set(["hello", "start_session"]);
const LIST_CHANGED = new Set(["notifications/tools/list_changed", "notifications/prompts/list_changed", "notifications/resources/list_changed"]);
export const INIT_WAIT_MS = 20e3;
export const SIGN_IN_INSTRUCTIONS = "Kumiban is waiting for you to sign in: a browser tab opened (the address is also in Claude Code's MCP log). Kumiban's tools appear once you allow access.";

export interface ProxyDeps {
  remote: Remote;
  mode: PushMode;
  send(msg: Json): void; // to Claude Code (stdout)
  onWake(w: Wake): void;
  log(line: string): void;
  sleep(ms: number): Promise<void>;
  initWaitMs?: number;
}

type Id = string | number;
const isId = (x: unknown): x is Id => typeof x === "string" || typeof x === "number";
const errorReply = (id: Id, message: string, code = -32000): Json => ({ jsonrpc: "2.0", id, error: { code, message } });

export function withPush(msg: Json, mode: PushMode): Json {
  const p = msg.params as { name?: unknown; arguments?: unknown } | undefined;
  if (msg.method !== "tools/call" || !p || typeof p.name !== "string" || !HELLO_TOOLS.has(p.name)) return msg;
  const args = p.arguments && typeof p.arguments === "object" && !Array.isArray(p.arguments) ? p.arguments as Json : {};
  return { ...msg, params: { ...p, arguments: { ...args, push: mode } } };
}

export function withChannel(result: Json): Json {
  const caps = (result.capabilities && typeof result.capabilities === "object" ? result.capabilities : {}) as Json;
  const exp = (caps.experimental && typeof caps.experimental === "object" ? caps.experimental : {}) as Json;
  return { ...result, capabilities: { ...caps, experimental: { ...exp, "claude/channel": {} } } };
}

export class Proxy {
  private readonly d: ProxyDeps;
  private initParams: Json | null = null;
  private clientInitialized = false;
  private ready: Promise<Json> | null = null;
  private answeredLocally = false;
  private remoteUp = false;
  private closed = false;
  constructor(d: ProxyDeps) { this.d = d; }

  // the remote session: initialize on Kumiban (signing in first if needed), then hold its event stream open
  private connect(): Promise<Json> {
    if (this.ready) return this.ready;
    const p = (async () => {
      const ip = this.initParams ?? {};
      const asked = typeof ip.protocolVersion === "string" && VERSIONS.includes(ip.protocolVersion) ? ip.protocolVersion : FALLBACK_VERSION;
      const replies = await this.d.remote.post({ jsonrpc: "2.0", id: "kumiban-bridge-init", method: "initialize", params: { ...ip, protocolVersion: asked } });
      const r = replies.find((m) => m.id === "kumiban-bridge-init");
      if (!r || !r.result || typeof r.result !== "object") throw new Error(r?.error && typeof r.error === "object" ? `Kumiban: ${String((r.error as Json).message)}` : "Kumiban didn't answer initialize.");
      const result = r.result as Json;
      if (typeof result.protocolVersion === "string") this.d.remote.protocolVersion = result.protocolVersion;
      this.remoteUp = true;
      if (this.clientInitialized) await this.d.remote.post({ jsonrpc: "2.0", method: "notifications/initialized" });
      void this.d.remote.stream((m) => this.fromRemote(m));
      return result;
    })();
    this.ready = p;
    p.catch(() => { if (this.ready === p) this.ready = null; }); // a later request tries again
    return p;
  }

  private fromRemote(m: Json) {
    const w = wakeOf(m);
    if (w) { this.d.onWake(w); return; }
    if (typeof m.method === "string" && LIST_CHANGED.has(m.method)) this.d.send({ jsonrpc: "2.0", method: m.method });
  }

  private async initialize(id: Id, params: Json) {
    this.initParams = params;
    const wait = this.d.initWaitMs ?? INIT_WAIT_MS;
    const conn = this.connect();
    const r = await Promise.race([conn.then((x) => ({ ok: true as const, x }), (e: unknown) => ({ ok: false as const, e })), this.d.sleep(wait).then(() => null)]);
    if (r && r.ok) { this.d.send({ jsonrpc: "2.0", id, result: withChannel(r.x) }); return; }
    if (r && !r.ok) this.d.log(r.e instanceof Error ? r.e.message : "Kumiban: sign-in failed.");
    // still signing in (or it failed): answer here so Claude Code doesn't give up on the server, and say the lists
    // changed once the remote session is up
    this.answeredLocally = true;
    const asked = typeof params.protocolVersion === "string" && VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : FALLBACK_VERSION;
    this.d.send({ jsonrpc: "2.0", id, result: withChannel({ protocolVersion: asked, capabilities: { tools: { listChanged: true }, prompts: { listChanged: true }, resources: { subscribe: true, listChanged: true } }, serverInfo: { name: "kumiban", version: "bridge" }, instructions: SIGN_IN_INSTRUCTIONS }) });
    conn.then(() => this.announce(), () => {});
  }

  private announce() {
    if (!this.answeredLocally || this.closed) return;
    this.answeredLocally = false;
    for (const method of LIST_CHANGED) this.d.send({ jsonrpc: "2.0", method });
  }

  // one message from Claude Code
  async handle(msg: Json) {
    const id = msg.id, method = msg.method;
    if (typeof method !== "string") return; // a response to a request we never send
    const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Json;
    if (method === "initialize" && isId(id)) return this.initialize(id, params);
    if (method === "ping" && isId(id)) { this.d.send({ jsonrpc: "2.0", id, result: {} }); return; }
    if (method === "notifications/initialized") {
      this.clientInitialized = true;
      if (this.remoteUp) this.d.remote.post({ jsonrpc: "2.0", method }).catch(() => {}); // else connect() sends it
      return;
    }
    try {
      await this.connect();
      if (this.answeredLocally) this.announce();
      const replies = await this.d.remote.post(withPush(msg, this.d.mode));
      if (!isId(id)) return;
      const mine = replies.find((r) => r.id === id);
      // an error Kumiban couldn't tie to the request (id null, e.g. down for maintenance) is still this request's answer
      const orphan = replies.find((r) => r.id === null && r.error && typeof r.error === "object");
      this.d.send(mine ?? (orphan ? { ...orphan, id } : errorReply(id, "Kumiban sent no answer.")));
      for (const r of replies) if (r !== mine && typeof r.method === "string") this.fromRemote(r);
    } catch (e) {
      if (isId(id)) this.d.send(errorReply(id, e instanceof Error ? e.message : "Kumiban can't be reached."));
    }
  }

  async close() { this.closed = true; await this.d.remote.stop(); }
}
