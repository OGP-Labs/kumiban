// SPDX-License-Identifier: FSL-1.1-MIT
// Sign-in for the bridge: OAuth 2.1 with PKCE against the Kumiban server's own metadata, dynamic client registration
// and a loopback redirect (http://127.0.0.1:<random port>/callback). The refresh token and client id are kept in
// <config dir>/credentials.json (0600, directory 0700), one entry per Kumiban address. Access tokens live in memory
// only and are refreshed before they expire. Tokens are never printed. Only one process on the machine runs the
// browser sign-in for an address at a time (<config dir>/run/signin-<hash>.lock); the others wait for its credentials.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const configDir = (env: NodeJS.ProcessEnv = process.env) => env.KUMIBAN_CONFIG_DIR || path.join(os.homedir(), ".config", "kumiban");

export interface Saved { client_id: string; refresh_token: string }
interface File { version: 1; servers: Record<string, Saved> }

// credentials.json: read, and write atomically with 0600 inside a 0700 directory
export class CredentialStore {
  readonly file: string;
  constructor(dir: string) { this.file = path.join(dir, "credentials.json"); }
  private read(): File {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<File>;
      if (j && typeof j === "object" && j.servers && typeof j.servers === "object") return { version: 1, servers: j.servers };
    } catch { /* missing or unreadable: start empty */ }
    return { version: 1, servers: {} };
  }
  get(server: string): Saved | null {
    const s = this.read().servers[server];
    return s && typeof s.client_id === "string" && typeof s.refresh_token === "string" ? s : null;
  }
  // keeps the client id when only the refresh token changes; null removes the entry (sign out)
  set(server: string, v: Saved | null) {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    const f = this.read();
    if (v) f.servers[server] = v; else delete f.servers[server];
    const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + "\n", { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.file);
  }
}

export interface Endpoints { authorization_endpoint: string; token_endpoint: string; registration_endpoint?: string; revocation_endpoint?: string }
export interface TokenSet { access_token: string; refresh_token?: string; expires_in?: number }

// What the sign-in needs from the outside world, so tests can replace it: a loopback listener that returns the
// redirect URI and waits for the callback, and a way to open the browser.
export interface Loopback { redirectUri: string; waitForCallback(): Promise<URLSearchParams>; close(): void }
export interface AuthDeps {
  fetch: Fetch;
  store: CredentialStore;
  listen(): Promise<Loopback>;
  openBrowser(url: string): void;
  log(line: string): void;
  now(): number;
  // for the sign-in lock: this process's id, whether a process is still running, and a pause between checks
  pid: number;
  alive(pid: number): boolean;
  sleep(ms: number): Promise<void>;
}

const b64url = (b: Buffer) => b.toString("base64url");
export const CLIENT_NAME = "Claude Code (Kumiban bridge)";
const REFRESH_EARLY_MS = 120e3, SIGN_IN_MS = 10 * 60e3, LOCK_POLL_MS = 1000;
interface Lock { pid: number; started: number; id: string }

export class AuthError extends Error {}

// the trailing-slash-free origin + path the user configured, e.g. https://kumiban.com
export const normBase = (u: string) => u.replace(/\/+$/, "");

export class Auth {
  readonly base: string;
  private readonly d: AuthDeps;
  private access: string | null = null;
  private expiresAt = 0;
  private inflight: Promise<string> | null = null;
  private meta: Endpoints | null = null;
  constructor(base: string, deps: AuthDeps) { this.base = normBase(base); this.d = deps; }

  // a valid access token: the one in memory, else a refresh, else (interactive only: a request from Claude Code) a
  // browser sign-in. The event stream asks non-interactively, so a cancelled or revoked sign-in never reopens the
  // browser on its own.
  token(interactive = true): Promise<string> {
    if (this.access && this.d.now() < this.expiresAt - REFRESH_EARLY_MS) return Promise.resolve(this.access);
    if (!this.inflight) this.inflight = this.obtain(interactive).finally(() => { this.inflight = null; });
    return this.inflight;
  }
  // the server refused the token (401): forget it, the next token() refreshes or signs in
  invalidate(rejected: string) { if (this.access === rejected) { this.access = null; this.expiresAt = 0; } }
  get signedIn() { return this.access !== null; }

  private async obtain(interactive: boolean): Promise<string> {
    // re-read the file each time: another Claude Code window may have rotated the refresh token meanwhile
    let dead: string | undefined;
    for (let i = 0; i < 2; i++) {
      const saved = this.d.store.get(this.base);
      if (!saved) break;
      const r = await this.refresh(saved);
      if (r === "ok") return this.access!;
      if (r === "network") throw new AuthError("Kumiban can't be reached to refresh the sign-in.");
      dead = saved.refresh_token;
      const now = this.d.store.get(this.base);
      if (now && now.refresh_token !== saved.refresh_token) continue; // another window refreshed first: use its token
      break;
    }
    if (!interactive) throw new AuthError("Not signed in to Kumiban.");
    await this.signInOnce(dead);
    return this.access!;
  }

  // One browser sign-in per machine and address. Whoever holds the lock first refreshes with the saved credentials
  // if there are any it hasn't seen refused, else signs in in the browser. The others wait and take the lock after
  // it, so they refresh one at a time with the newest token: the server allows a refresh token to be used twice at
  // most, and a third use revokes the sign-in. A lock whose process is gone, or older than the sign-in timeout, is
  // taken over. `dead` is a saved refresh token the server already refused.
  private async signInOnce(dead?: string) {
    const file = path.join(path.dirname(this.d.store.file), "run", `signin-${crypto.createHash("sha256").update(this.base).digest("hex").slice(0, 16)}.lock`);
    const since = this.d.now();
    let told = false;
    for (;;) {
      // checked before the lock: a holder still signing in after the timeout is stale, but this session didn't
      // ask for a browser tab 10 minutes ago, so it gives up rather than open one now
      if (told && this.d.now() - since >= SIGN_IN_MS) throw new AuthError("The Kumiban sign-in in another Claude Code session didn't finish in 10 minutes. Try again.");
      const mine = this.takeLock(file);
      if (mine) {
        try {
          for (;;) {
            const saved = this.d.store.get(this.base);
            if (!saved || saved.refresh_token === dead) break;
            const r = await this.refresh(saved);
            if (r === "ok") return;
            if (r === "network") throw new AuthError("Kumiban can't be reached to refresh the sign-in.");
            dead = saved.refresh_token;
          }
          await this.signIn();
          return;
        } finally { this.releaseLock(file, mine); }
      }
      if (!told) { this.d.log("Kumiban: another Claude Code session is signing in; waiting."); told = true; }
      await this.d.sleep(LOCK_POLL_MS);
    }
  }

  // create the lock complete or not at all: write a temp file, then hard-link it into place (fails if it exists)
  private takeLock(file: string): Lock | null {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const lock: Lock = { pid: this.d.pid, started: this.d.now(), id: b64url(crypto.randomBytes(8)) };
    const tmp = `${file}.${lock.id}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(lock), { mode: 0o600 });
    try {
      for (let i = 0; i < 2; i++) {
        try { fs.linkSync(tmp, file); return lock; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
        const held = readLock(file);
        if (held === undefined) continue; // released meanwhile
        if (held && this.d.alive(held.pid) && this.d.now() - held.started < SIGN_IN_MS) return null;
        // stale (or unreadable): remove it unless it changed since it was read, then try once more
        if (sameLock(readLock(file), held)) fs.rmSync(file, { force: true });
      }
      return null;
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  private releaseLock(file: string, lock: Lock) {
    if (sameLock(readLock(file), lock)) fs.rmSync(file, { force: true });
  }

  private async endpoints(): Promise<Endpoints> {
    if (this.meta) return this.meta;
    // RFC 9728 protected resource metadata names the authorization server; RFC 8414 metadata names its endpoints
    let as = this.base;
    try {
      const pr = await this.d.fetch(`${this.base}/.well-known/oauth-protected-resource/mcp`, { headers: { accept: "application/json" } });
      if (pr.ok) { const j = await pr.json() as { authorization_servers?: unknown }; if (Array.isArray(j.authorization_servers) && typeof j.authorization_servers[0] === "string") as = normBase(j.authorization_servers[0]); }
    } catch { /* fall back to the base address */ }
    const r = await this.d.fetch(`${as}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" } });
    if (!r.ok) throw new AuthError(`Kumiban at ${this.base} has no sign-in metadata (HTTP ${r.status}). Check KUMIBAN_URL.`);
    const j = await r.json() as Partial<Endpoints>;
    if (typeof j.authorization_endpoint !== "string" || typeof j.token_endpoint !== "string") throw new AuthError("Kumiban's sign-in metadata is incomplete.");
    this.meta = { authorization_endpoint: j.authorization_endpoint, token_endpoint: j.token_endpoint, registration_endpoint: j.registration_endpoint, revocation_endpoint: j.revocation_endpoint };
    return this.meta;
  }

  private keep(t: TokenSet, clientId: string, oldRefresh?: string) {
    this.access = t.access_token;
    this.expiresAt = this.d.now() + (typeof t.expires_in === "number" && t.expires_in > 0 ? t.expires_in : 3600) * 1000;
    const refresh = t.refresh_token ?? oldRefresh;
    if (refresh) this.d.store.set(this.base, { client_id: clientId, refresh_token: refresh });
  }

  private async tokenRequest(body: Record<string, string>): Promise<{ ok: true; t: TokenSet } | { ok: false; network: boolean }> {
    const m = await this.endpoints();
    let r: Response;
    try {
      r = await this.d.fetch(m.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(body).toString() });
    } catch { return { ok: false, network: true }; }
    if (!r.ok) return { ok: false, network: r.status >= 500 };
    const t = await r.json() as Partial<TokenSet>;
    if (typeof t.access_token !== "string") return { ok: false, network: false };
    return { ok: true, t: t as TokenSet };
  }

  private async refresh(s: Saved): Promise<"ok" | "invalid" | "network"> {
    let res;
    try { res = await this.tokenRequest({ grant_type: "refresh_token", refresh_token: s.refresh_token, client_id: s.client_id }); }
    catch { return "network"; }
    if (!res.ok) return res.network ? "network" : "invalid";
    this.keep(res.t, s.client_id, s.refresh_token);
    return "ok";
  }

  private async register(m: Endpoints, redirectUri: string): Promise<string> {
    if (!m.registration_endpoint) throw new AuthError("Kumiban doesn't offer client registration.");
    const r = await this.d.fetch(m.registration_endpoint, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ client_name: CLIENT_NAME, redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) });
    if (!r.ok) throw new AuthError(`Kumiban refused the client registration (HTTP ${r.status}).`);
    const j = await r.json() as { client_id?: unknown };
    if (typeof j.client_id !== "string") throw new AuthError("Kumiban's registration reply has no client id.");
    return j.client_id;
  }

  // the browser sign-in; reuses the saved client id (loopback redirects match on any port, RFC 8252 §7.3)
  async signIn() {
    const m = await this.endpoints();
    const lb = await this.d.listen();
    try {
      const clientId = this.d.store.get(this.base)?.client_id ?? await this.register(m, lb.redirectUri);
      const verifier = b64url(crypto.randomBytes(32));
      const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
      const state = b64url(crypto.randomBytes(16));
      const u = new URL(m.authorization_endpoint);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("client_id", clientId);
      u.searchParams.set("redirect_uri", lb.redirectUri);
      u.searchParams.set("code_challenge", challenge);
      u.searchParams.set("code_challenge_method", "S256");
      u.searchParams.set("state", state);
      u.searchParams.set("scope", "kumiban");
      u.searchParams.set("resource", `${this.base}/mcp`);
      this.d.log(`Kumiban: sign in to ${this.base} in your browser. If it didn't open, open this address: ${u.toString()}`);
      this.d.openBrowser(u.toString());
      const q = await lb.waitForCallback();
      if (q.get("state") !== state) throw new AuthError("The sign-in reply didn't match this request. Try again.");
      const err = q.get("error");
      if (err) throw new AuthError(err === "access_denied" ? "Sign-in was cancelled." : `Sign-in failed (${err}).`);
      const code = q.get("code");
      if (!code) throw new AuthError("The sign-in reply had no code.");
      const res = await this.tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: lb.redirectUri, client_id: clientId });
      if (!res.ok) throw new AuthError("Kumiban refused the sign-in code. Try again.");
      this.keep(res.t, clientId);
      this.d.log(`Kumiban: signed in to ${this.base}.`);
    } finally { lb.close(); }
  }

  // sign out: revoke the refresh token (best effort) and forget it
  async signOut() {
    const s = this.d.store.get(this.base);
    if (s) {
      try {
        const m = await this.endpoints();
        if (m.revocation_endpoint) await this.d.fetch(m.revocation_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: s.refresh_token, token_type_hint: "refresh_token", client_id: s.client_id }).toString() });
      } catch { /* offline: forgetting it locally is still a sign-out on this machine */ }
    }
    this.d.store.set(this.base, null);
    this.access = null; this.expiresAt = 0;
    return !!s;
  }
}

// undefined: no lock file; null: unreadable
function readLock(file: string): Lock | null | undefined {
  let raw: string;
  try { raw = fs.readFileSync(file, "utf8"); } catch { return undefined; }
  try {
    const j = JSON.parse(raw) as Partial<Lock>;
    return typeof j.pid === "number" && typeof j.started === "number" && typeof j.id === "string" ? { pid: j.pid, started: j.started, id: j.id } : null;
  } catch { return null; }
}
const sameLock = (a: Lock | null | undefined, b: Lock | null | undefined) => a === b || (!!a && !!b && a.id === b.id);

// a process is running if signal 0 reaches it (EPERM: it runs as someone else)
export function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

// the real loopback listener: 127.0.0.1 on a random port, one /callback, closed after it or after 10 minutes
export function listenLoopback(): Promise<Loopback> {
  return new Promise((resolve, reject) => {
    let done: (q: URLSearchParams) => void = () => {};
    let fail: (e: Error) => void = () => {};
    const got = new Promise<URLSearchParams>((res, rej) => { done = res; fail = rej; });
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method !== "GET" || u.pathname !== "/callback") { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found"); return; }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
        .end(u.searchParams.get("error") ? "Kumiban sign-in didn't finish. You can close this tab and try again from Claude Code." : "Signed in to Kumiban. You can close this tab and go back to Claude Code.");
      done(u.searchParams);
    });
    const timer = setTimeout(() => fail(new AuthError("Sign-in timed out after 10 minutes.")), SIGN_IN_MS);
    timer.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      const port = a && typeof a === "object" ? a.port : 0;
      resolve({ redirectUri: `http://127.0.0.1:${port}/callback`, waitForCallback: () => got, close: () => { clearTimeout(timer); srv.close(); srv.closeAllConnections?.(); } });
    });
  });
}

export function openBrowser(url: string) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    const p = spawn(cmd as string, args as string[], { stdio: "ignore", detached: true });
    p.on("error", () => {}); // no browser opener: the address is on stderr
    p.unref();
  } catch { /* the address is on stderr */ }
}
