// SPDX-License-Identifier: FSL-1.1-MIT
// The Kumiban side of the bridge: MCP Streamable HTTP to <KUMIBAN_URL>/mcp. POSTs JSON-RPC with the bearer token and
// the Mcp-Session-Id the server issued on initialize, and holds the session's GET event stream open, reconnecting
// with backoff and Last-Event-ID so the server replays what was missed.
import type { Fetch } from "./auth.ts";

export interface TokenSource { token(interactive?: boolean): Promise<string>; invalidate(rejected: string): void; readonly signedIn: boolean }
export type Json = Record<string, unknown>;

export class RemoteError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export interface RemoteDeps { fetch: Fetch; auth: TokenSource; sleep(ms: number): Promise<void>; now(): number; log(line: string): void }

// SSE: split a byte stream into events ({id?, event?, data})
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ id?: string; event?: string; data: string }> {
  const dec = new TextDecoder();
  let buf = "";
  let ev: { id?: string; event?: string; data: string[] } = { data: [] };
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.search(/\r\n|\r|\n/)) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + (buf.startsWith("\r\n", nl) ? 2 : 1));
        if (line === "") {
          if (ev.data.length || ev.id !== undefined) yield { ...(ev.id !== undefined ? { id: ev.id } : {}), ...(ev.event ? { event: ev.event } : {}), data: ev.data.join("\n") };
          ev = { data: [] };
          continue;
        }
        if (line.startsWith(":")) continue; // comment (": ping")
        const i = line.indexOf(":");
        const field = i < 0 ? line : line.slice(0, i);
        const val = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
        if (field === "data") ev.data.push(val);
        else if (field === "id" && !val.includes("\0")) ev.id = val;
        else if (field === "event") ev.event = val;
      }
    }
  } finally { reader.releaseLock(); }
}

const parse = (s: string): unknown => { try { return JSON.parse(s); } catch { return null; } };

export const BACKOFF_MS = [1e3, 2e3, 4e3, 8e3, 16e3, 30e3, 60e3];
const STABLE_MS = 30e3;

export class Remote {
  readonly url: string;
  sessionId: string | null = null;
  protocolVersion: string | null = null;
  lastEventId: string | null = null;
  private readonly d: RemoteDeps;
  private streaming = false;
  private stopped = false;
  private abort: AbortController | null = null;
  constructor(base: string, deps: RemoteDeps) { this.url = `${base.replace(/\/+$/, "")}/mcp`; this.d = deps; }

  private headers(token: string, extra: Record<string, string> = {}) {
    const h: Record<string, string> = { authorization: `Bearer ${token}`, ...extra };
    if (this.sessionId) h["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion) h["mcp-protocol-version"] = this.protocolVersion;
    return h;
  }

  // one authorised request; a 401 drops the token and tries once more with a fresh one
  private async authed(init: (token: string) => RequestInit & { signal?: AbortSignal }, interactive = true): Promise<Response> {
    for (let i = 0; ; i++) {
      const token = await this.d.auth.token(interactive);
      const r = await this.d.fetch(this.url, init(token));
      if (r.status !== 401 || i > 0) return r;
      await r.body?.cancel().catch(() => {});
      this.d.auth.invalidate(token);
    }
  }

  // POST one JSON-RPC message; resolves with the JSON-RPC messages the server answered with (none for a notification)
  async post(msg: Json): Promise<Json[]> {
    const r = await this.authed((token) => ({ method: "POST", headers: this.headers(token, { "content-type": "application/json", accept: "application/json, text/event-stream" }), body: JSON.stringify(msg) }));
    if (msg.method === "initialize") {
      const sid = r.headers.get("mcp-session-id");
      if (sid) this.sessionId = sid;
    }
    if (r.status === 202 || r.status === 204) { await r.body?.cancel().catch(() => {}); return []; }
    const type = r.headers.get("content-type") ?? "";
    if (type.includes("text/event-stream") && r.body) {
      const out: Json[] = [];
      for await (const e of sseEvents(r.body)) { const j = parse(e.data); if (j && typeof j === "object") out.push(j as Json); }
      return out;
    }
    const text = await r.text();
    const j = parse(text);
    if (j && typeof j === "object" && (Array.isArray(j) || "jsonrpc" in j)) return (Array.isArray(j) ? j : [j]) as Json[];
    const desc = j && typeof j === "object" && typeof (j as Json).error_description === "string" ? String((j as Json).error_description) : `HTTP ${r.status}`;
    throw new RemoteError(`Kumiban: ${desc}`, r.status);
  }

  // hold the GET stream open until stop(); every JSON-RPC message on it goes to onMessage
  async stream(onMessage: (m: Json) => void) {
    if (this.streaming) return;
    this.streaming = true;
    let failures = 0;
    try {
      while (!this.stopped) {
        const started = this.d.now();
        try {
          this.abort = new AbortController();
          const signal = this.abort.signal;
          const r = await this.authed((token) => ({ method: "GET", headers: this.headers(token, { accept: "text/event-stream", ...(this.lastEventId ? { "last-event-id": this.lastEventId } : {}) }), signal }), false);
          if (r.ok && r.body && (r.headers.get("content-type") ?? "").includes("text/event-stream")) {
            for await (const e of sseEvents(r.body)) {
              if (e.id) this.lastEventId = e.id;
              const j = parse(e.data);
              if (j && typeof j === "object" && !Array.isArray(j)) onMessage(j as Json);
            }
          } else {
            await r.body?.cancel().catch(() => {});
            this.d.log(`Kumiban: the event stream was refused (HTTP ${r.status}); trying again.`);
          }
        } catch (e) {
          if (this.stopped) break;
          this.d.log(`Kumiban: the event stream dropped (${e instanceof Error ? e.message : "error"}); reconnecting.`);
        }
        if (this.stopped) break;
        // a stream that stayed up a while starts the backoff over
        failures = this.d.now() - started >= STABLE_MS ? 0 : failures + 1;
        await this.d.sleep(failures === 0 ? BACKOFF_MS[0]! : BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1]!);
      }
    } finally { this.streaming = false; }
  }

  // end: close the stream and end the session on the server (best effort)
  async stop() {
    this.stopped = true;
    this.abort?.abort();
    if (!this.sessionId || !this.d.auth.signedIn) return; // never start a sign-in on the way out
    try {
      const token = await Promise.race([this.d.auth.token(false), this.d.sleep(2e3).then(() => null)]);
      if (token) await this.d.fetch(this.url, { method: "DELETE", headers: this.headers(token) });
    } catch { /* going away anyway */ }
  }
}
