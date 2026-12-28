// SPDX-License-Identifier: FSL-1.1-MIT
// The stdio MCP server Claude Code talks to. It forwards initialize, tools, resources and prompts to Kumiban unchanged,
// with two additions: it declares the `claude/channel` capability (Claude Code channels reference) and it adds
// `push` and (1.9.0) `plugin_version` to every hello call. Wakes on the remote session's event stream go to onWake.
// 1.21.4: a new Kumiban session (a restarted bridge, `claude --resume`) never heard this conversation's hello, and
// Claude doesn't call it again. When the bridge knows the conversation (conversation.ts), it says that hello again on
// the new session itself, with resume_session = the earlier session, and Claude Code never sees that call.
import { readFileSync } from "node:fs";
import type { Json, Remote } from "./remote.ts";
import type { PushMode } from "./handoff.ts";
import { helloArgs, type HelloStore } from "./conversation.ts";
import { wakeOf, type Wake } from "./wake.ts";

// Protocol revisions the bridge speaks. Not 2026-07-28: Claude Code doesn't register a channel server that negotiates
// that revision (MCP docs, "Push messages with channels"), so the bridge stays on the earlier handshake.
export const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const FALLBACK_VERSION = "2025-06-18";
export const HELLO_TOOLS = new Set(["hello", "start_session"]);
const LIST_CHANGED = new Set(["notifications/tools/list_changed", "notifications/prompts/list_changed", "notifications/resources/list_changed"]);
export const INIT_WAIT_MS = 20e3;
// at start the plugin's SessionStart hook may not have written the conversation yet: look once more after this long
export const RETRY_HELLO_MS = 10e3;
// 1.9.0 (SPEC §6.2 hello): this plugin's own version, sent on every hello so the server can say when a newer one is out
function readVersion(): string | null {
  try { const v = (JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8")) as { version?: unknown }).version; return typeof v === "string" ? v : null; } catch { return null; }
}
export const PLUGIN_VERSION = readVersion();
const helloExtras = (mode: PushMode): Json => ({ push: mode, ...(PLUGIN_VERSION ? { plugin_version: PLUGIN_VERSION } : {}) });
export const SIGN_IN_INSTRUCTIONS = "Kumiban is waiting for you to sign in: a browser tab opened (the address is also in Claude Code's MCP log). Kumiban's tools appear once you allow access.";

export interface ProxyDeps {
  remote: Remote;
  mode: PushMode;
  send(msg: Json): void; // to Claude Code (stdout)
  onWake(w: Wake): void;
  // 1.22.5: Claude called a tool (delivery.ts: a woken session answers its wake with one)
  onToolCall?(): void;
  log(line: string): void;
  sleep(ms: number): Promise<void>;
  initWaitMs?: number;
  // this conversation's id, when known, and where its hellos are kept; without both the bridge never says hello itself
  conversation?: () => string | null;
  hellos?: HelloStore;
  retryHelloMs?: number;
}

type Id = string | number;
const isId = (x: unknown): x is Id => typeof x === "string" || typeof x === "number";
const errorReply = (id: Id, message: string, code = -32000): Json => ({ jsonrpc: "2.0", id, error: { code, message } });

// the session id a successful hello reply carries (structuredContent, else the text content), or null
export function helloSession(reply: Json | undefined): string | null {
  const r = reply?.result as { isError?: unknown; structuredContent?: unknown; content?: unknown } | undefined;
  if (!r || typeof r !== "object" || r.isError) return null;
  let out = r.structuredContent as { session?: unknown } | undefined;
  if (!out && Array.isArray(r.content)) {
    const t = (r.content as { type?: unknown; text?: unknown }[]).find((c) => c.type === "text" && typeof c.text === "string");
    try { out = JSON.parse(String(t?.text)) as { session?: unknown }; } catch { out = undefined; }
  }
  return out && typeof out.session === "string" ? out.session : null;
}

export function withPush(msg: Json, mode: PushMode): Json {
  const p = msg.params as { name?: unknown; arguments?: unknown } | undefined;
  if (msg.method !== "tools/call" || !p || typeof p.name !== "string" || !HELLO_TOOLS.has(p.name)) return msg;
  const args = p.arguments && typeof p.arguments === "object" && !Array.isArray(p.arguments) ? p.arguments as Json : {};
  return { ...msg, params: { ...p, arguments: { ...args, ...helloExtras(mode) } } };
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
  // the Kumiban session a hello went out on (Claude's or the bridge's), and the bridge's own hello in flight
  private helloOn: string | null = null;
  private rehelloing: Promise<void> | null = null;
  private helloSeq = 0;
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
      void this.rehelloSoon();
      return result;
    })();
    this.ready = p;
    p.catch(() => { if (this.ready === p) this.ready = null; }); // a later request tries again
    return p;
  }

  // a new Kumiban session: say this conversation's hello on it now, so it is woken and gets its messages; at start the
  // conversation may not be known yet, so look once more a little later
  private async rehelloSoon() {
    if (!this.d.conversation || !this.d.hellos) return;
    await this.rehello();
    if (this.helloOn === this.d.remote.sessionId || this.closed) return;
    await this.d.sleep(this.d.retryHelloMs ?? RETRY_HELLO_MS);
    if (!this.closed) await this.rehello();
  }

  // the bridge's own hello, once per Kumiban session, only for a conversation that said hello before
  private rehello(): Promise<void> {
    if (this.rehelloing) return this.rehelloing;
    const p = (async () => {
      const sid = this.d.remote.sessionId;
      if (!sid || this.helloOn === sid || !this.d.conversation || !this.d.hellos) return;
      const conv = this.d.conversation();
      const said = conv ? this.d.hellos.load(conv) : null;
      if (!conv || !said) return;
      const call = async (args: Json) => {
        const id = `kumiban-bridge-hello-${++this.helloSeq}`;
        const replies = await this.d.remote.post({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "hello", arguments: { ...args, ...helloExtras(this.d.mode) } } });
        for (const r of replies) if (r.id !== id && typeof r.method === "string") this.fromRemote(r);
        return helloSession(replies.find((r) => r.id === id));
      };
      // the earlier session may be gone (another Kumiban, a removed agent): then a plain hello
      const session = (await call({ ...said.args, resume_session: said.session })) ?? (await call({ ...said.args }));
      if (!session) { this.d.log("Kumiban: couldn't say hello again on the new session; Claude will be asked to."); return; }
      this.helloOn = sid;
      this.d.hellos.save(conv, { args: said.args, session });
    })().catch((e: unknown) => { this.d.log(`Kumiban: hello again failed (${e instanceof Error ? e.message : "error"}).`); });
    this.rehelloing = p;
    void p.finally(() => { if (this.rehelloing === p) this.rehelloing = null; });
    return p;
  }

  // Claude's own hello went through: remember it for this conversation (a subagent's, with parent_session, isn't the
  // conversation's own)
  private remember(msg: Json, reply: Json | undefined) {
    const p = msg.params as { name?: unknown; arguments?: unknown } | undefined;
    if (msg.method !== "tools/call" || typeof p?.name !== "string" || !HELLO_TOOLS.has(p.name)) return;
    const session = helloSession(reply), args = helloArgs(p.arguments);
    if (!session) return;
    this.helloOn = this.d.remote.sessionId;
    if ((p.arguments as Json).parent_session || !args || !this.d.conversation || !this.d.hellos) return;
    const conv = this.d.conversation();
    if (conv) this.d.hellos.save(conv, { args, session });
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
    if (method === "tools/call") this.d.onToolCall?.();
    try {
      await this.connect();
      if (this.answeredLocally) this.announce();
      const p = params as { name?: unknown };
      const isHello = method === "tools/call" && typeof p.name === "string" && HELLO_TOOLS.has(p.name);
      if (method === "tools/call" && !isHello) await this.rehello();
      const replies = await this.d.remote.post(withPush(msg, this.d.mode));
      if (!isId(id)) return;
      const mine = replies.find((r) => r.id === id);
      if (isHello) this.remember(msg, mine);
      // an error Kumiban couldn't tie to the request (id null, e.g. down for maintenance) is still this request's answer
      const orphan = replies.find((r) => r.id === null && r.error && typeof r.error === "object");
      this.d.send(mine ?? (orphan ? { ...orphan, id } : errorReply(id, "Kumiban sent no answer.")));
      for (const r of replies) if (r !== mine && typeof r.method === "string") this.fromRemote(r);
    } catch (e) {
      if (isId(id)) this.d.send(errorReply(id, e instanceof Error ? e.message : "Kumiban can't be reached."));
    }
  }

  // 1.24.0 (usage.ts): report_usage on this Kumiban session, only once it is up (never starts a sign-in). True when
  // Kumiban answered without an error.
  async reportUsage(args: Json): Promise<boolean> {
    if (!this.remoteUp || this.closed) return false;
    const id = `kumiban-bridge-usage-${++this.helloSeq}`;
    const replies = await this.d.remote.post({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "report_usage", arguments: args } });
    for (const r of replies) if (r.id !== id && typeof r.method === "string") this.fromRemote(r);
    const r = replies.find((x) => x.id === id)?.result as { isError?: unknown } | undefined;
    return !!r && !r.isError;
  }

  async close() { this.closed = true; await this.d.remote.stop(); }
}
