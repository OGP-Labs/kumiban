// SPDX-License-Identifier: FSL-1.1-MIT
// The Kumiban GitHub App (v1.3.0): repository picking only. The REST API sits behind an interface (a fake in
// tests, no network); the app's JWT is RS256 from node:crypto; the connect state is an HMAC over workspace, person and
// expiry. Installation access tokens are minted when the repository list is fetched and never stored.
import { signingKey } from "./secrets-key.ts";
import type { SealKey } from "./secrets-key.ts";
import crypto from "node:crypto";
import { normRepo } from "../shared/repo.ts";

export interface GhInstallation { id: number; login: string; type: "Organization" | "User" }
export interface GhRepo { repo: string; private: boolean; pushedAt: string | null }
export interface GitHubApi {
  // github.com/apps/<slug>/installations/new: pick an org or account and its repositories; state comes back on the callback
  installUrl(slug: string, state: string): string;
  // the user-to-server code from "Request user authorization during installation" → a user token (used once, never kept)
  userToken(o: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<string>;
  // the installations of this app the person can reach: proves the installation_id on the callback is theirs
  userInstallations(userToken: string): Promise<GhInstallation[]>;
  // 1.3.0 review: whether this person administers the installation's account (the account itself, or an organisation
  // admin). /user/installations also lists installations where the person only has read access to one repository.
  isAccountAdmin(userToken: string, inst: GhInstallation): Promise<boolean>;
  // perms: what the token may do; metadata read (the repository list) unless given. 1.3.2: pull requests, checks and
  // commit statuses read, for the pull request status chip
  installationToken(appJwt: string, installationId: number, perms?: Record<string, "read">): Promise<string>;
  installationRepos(token: string): Promise<GhRepo[]>;
  // 1.3.2: one pull request's state and its head commit's checks (check runs and commit statuses together)
  pullStatus(token: string, repo: string, number: number): Promise<GhPull>;
}
export interface GhPull { state: "open" | "draft" | "merged" | "closed"; title: string; checks: "passing" | "failing" | "pending" | null; mergedAt?: string | null }
export const PR_PERMS = { metadata: "read", pull_requests: "read", checks: "read", statuses: "read" } as const;
// check runs and commit statuses to one word: any failure fails; anything still running is pending; none at all is null
export function checksOf(runs: { status?: string | null; conclusion?: string | null }[], combined: { state?: string | null; total?: number }): GhPull["checks"] {
  const bad = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure", "stale"]);
  if (runs.some((r) => r.status === "completed" && bad.has(r.conclusion ?? "")) || ((combined.total ?? 0) > 0 && (combined.state === "failure" || combined.state === "error"))) return "failing";
  if (runs.some((r) => r.status !== "completed") || ((combined.total ?? 0) > 0 && combined.state === "pending")) return "pending";
  return runs.length || (combined.total ?? 0) > 0 ? "passing" : null;
}

const API = "https://api.github.com";
const MAX_PAGES = 10; // 1,000 repositories; the picker still takes a typed owner/name beyond that
export function httpGitHub(fetchImpl: typeof fetch = fetch): GitHubApi {
  const call = async <T>(url: string, init: { method?: string; token?: string; bearer?: string; body?: unknown } = {}): Promise<T> => {
    const r = await fetchImpl(url.startsWith("http") ? url : API + url, {
      method: init.method ?? "GET",
      headers: { accept: url.startsWith("http") ? "application/json" : "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "Kumiban", ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}), ...(init.body ? { "content-type": "application/json" } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`github ${init.method ?? "GET"} ${url.split("?")[0]}: ${r.status}`);
    return (await r.json()) as T;
  };
  return {
    installUrl: (slug, state) => `https://github.com/apps/${encodeURIComponent(slug)}/installations/new?${new URLSearchParams({ state })}`,
    async userToken({ clientId, clientSecret, code, redirectUri }) {
      const o = await call<{ access_token?: string; error?: string }>("https://github.com/login/oauth/access_token", { method: "POST", body: { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri } });
      if (!o.access_token) throw new Error(`github oauth: ${o.error ?? "no token"}`);
      return o.access_token;
    },
    async userInstallations(userToken) {
      const out: GhInstallation[] = [];
      for (let p = 1; p <= MAX_PAGES; p++) {
        const o = await call<{ installations?: { id: number; account?: { login?: string; type?: string } | null }[] }>(`/user/installations?per_page=100&page=${p}`, { bearer: userToken });
        const xs = o.installations ?? [];
        for (const i of xs) if (i.account?.login) out.push({ id: i.id, login: i.account.login, type: i.account.type === "User" ? "User" : "Organization" });
        if (xs.length < 100) break;
      }
      return out;
    },
    async isAccountAdmin(userToken, inst) {
      if (inst.type === "User") {
        const me = await call<{ login?: string }>("/user", { bearer: userToken });
        return !!me.login && me.login.toLowerCase() === inst.login.toLowerCase();
      }
      // needs the app's "Members: read" organisation permission; anything but an active admin membership is a no
      try {
        const m = await call<{ state?: string; role?: string }>(`/user/memberships/orgs/${encodeURIComponent(inst.login)}`, { bearer: userToken });
        return m.state === "active" && m.role === "admin";
      } catch { return false; }
    },
    async installationToken(appJwt, installationId, perms) {
      const o = await call<{ token?: string }>(`/app/installations/${installationId}/access_tokens`, { method: "POST", bearer: appJwt, body: { permissions: perms ?? { metadata: "read" } } });
      if (!o.token) throw new Error("github access_tokens: no token");
      return o.token;
    },
    async installationRepos(token) {
      const out: GhRepo[] = [];
      for (let p = 1; p <= MAX_PAGES; p++) {
        const o = await call<{ repositories?: { full_name: string; private: boolean; pushed_at: string | null }[] }>(`/installation/repositories?per_page=100&page=${p}`, { bearer: token });
        const xs = o.repositories ?? [];
        for (const r of xs) { const n = normRepo(r.full_name); if (n) out.push({ repo: n, private: !!r.private, pushedAt: r.pushed_at ?? null }); }
        if (xs.length < 100) break;
      }
      return out;
    },
    async pullStatus(token, repo, number) {
      const p = await call<{ state?: string; draft?: boolean; merged?: boolean; merged_at?: string | null; title?: string; head?: { sha?: string } }>(`/repos/${repo}/pulls/${number}`, { bearer: token });
      const state: GhPull["state"] = p.merged || p.merged_at ? "merged" : p.state === "closed" ? "closed" : p.draft ? "draft" : "open";
      const sha = p.head?.sha && /^[0-9a-f]{7,64}$/i.test(p.head.sha) ? p.head.sha : null;
      let checks: GhPull["checks"] = null;
      // a failed checks call throws so the caller keeps the last known status instead of saving "no checks"
      if (sha) {
        const [runs, st] = await Promise.all([
          call<{ check_runs?: { status?: string; conclusion?: string | null }[] }>(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`, { bearer: token }),
          call<{ state?: string; total_count?: number }>(`/repos/${repo}/commits/${sha}/status`, { bearer: token }),
        ]);
        checks = checksOf(runs.check_runs ?? [], { state: st.state, total: st.total_count });
      }
      return { state, title: String(p.title ?? "").slice(0, 300), checks, mergedAt: typeof p.merged_at === "string" ? p.merged_at : null };
    },
  };
}

// tests: a GitHub with one installation, never touching the network
export class FakeGitHub implements GitHubApi {
  installs: GhInstallation[] = [{ id: 4242, login: "acme", type: "Organization" }];
  repos: GhRepo[] = [{ repo: "acme/payments", private: true, pushedAt: "2026-12-07T10:00:00Z" }, { repo: "acme/web", private: false, pushedAt: "2026-12-08T10:00:00Z" }];
  calls: string[] = [];
  jwts: string[] = [];
  fail = false;
  installUrl(slug: string, state: string) { return `https://github.test/apps/${slug}/installations/new?state=${encodeURIComponent(state)}`; }
  async userToken(o: { code: string }) { this.calls.push("userToken"); if (o.code !== "good-code") throw new Error("bad_verification_code"); return "fake-user-token"; }
  async userInstallations(t: string) { this.calls.push("userInstallations"); if (t !== "fake-user-token") throw new Error("401"); return [...this.installs]; }
  admin = true;
  async isAccountAdmin(t: string, _inst: GhInstallation) { this.calls.push("isAccountAdmin"); if (t !== "fake-user-token") throw new Error("401"); return this.admin; }
  async installationToken(jwt: string, id: number, perms?: Record<string, string>) { this.calls.push(`installationToken:${id}`); this.jwts.push(jwt); this.perms.push(perms); if (this.fail) throw new Error("github down"); return "fake-installation-token"; }
  async installationRepos(t: string) { this.calls.push("installationRepos"); if (t !== "fake-installation-token") throw new Error("401"); return [...this.repos]; }
  // 1.3.2: pull requests by "owner/name#n"; one missing is a 404
  pulls = new Map<string, GhPull>();
  perms: (Record<string, string> | undefined)[] = [];
  async pullStatus(t: string, repo: string, n: number) {
    this.calls.push(`pullStatus:${repo}#${n}`);
    if (t !== "fake-installation-token") throw new Error("401");
    const p = this.pulls.get(`${repo}#${n}`);
    if (!p) throw new Error("github GET /repos/x/pulls/n: 404");
    return { ...p };
  }
}

/* ---------- the app's JWT: RS256, issued a minute back (clock drift), 9 minutes long (GitHub allows 10) ---------- */
const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
export function appJwt(appId: string, privateKeyPem: string, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000) - 60;
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })), body = b64u(JSON.stringify({ iat, exp: iat + 600, iss: appId }));
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), crypto.createPrivateKey(privateKeyPem));
  return `${head}.${body}.${b64u(sig)}`;
}

/* ---------- the connect state: <payload>.<hmac>, tied to the workspace and the person, 10 minutes ---------- */
export interface GhState { ws: string; user: string; exp: number }
const STATE_MS = 10 * 60e3;
// a key of its own for the state, derived from the sealing key (ENCRYPTION_KEY's, else GITHUB_TOKEN_KEY), so the sealing key never signs anything
const stateKey = (key: SealKey) => crypto.createHmac("sha256", signingKey(key)).update("kumiban github state v1").digest();
export function signState(key: SealKey, ws: string, user: string, now: Date): string {
  const p = b64u(JSON.stringify({ ws, user, exp: now.getTime() + STATE_MS, n: crypto.randomBytes(9).toString("base64url") }));
  return `${p}.${crypto.createHmac("sha256", stateKey(key)).update(p).digest("base64url")}`;
}
export function verifyState(key: SealKey, state: string, now: Date): GhState | null {
  const [p, sig, extra] = state.split(".");
  if (!p || !sig || extra !== undefined) return null;
  const want = Buffer.from(crypto.createHmac("sha256", stateKey(key)).update(p).digest("base64url"));
  if (want.length !== sig.length || !crypto.timingSafeEqual(want, Buffer.from(sig))) return null;
  try {
    const o = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Partial<GhState>;
    if (typeof o.ws !== "string" || typeof o.user !== "string" || typeof o.exp !== "number" || o.exp < now.getTime()) return null;
    return { ws: o.ws, user: o.user, exp: o.exp };
  } catch { return null; }
}

/* ---------- the repository list, cached briefly per installation row (memory only; never the token) ---------- */
export const REPO_CACHE_MS = 60e3;
const caches = new WeakMap<GitHubApi, Map<string, { at: number; repos: GhRepo[] }>>();
export async function cachedRepos(api: GitHubApi, rowId: string, now: Date, load: () => Promise<GhRepo[]>): Promise<GhRepo[]> {
  let m = caches.get(api);
  if (!m) { m = new Map(); caches.set(api, m); }
  const hit = m.get(rowId);
  if (hit && now.getTime() - hit.at < REPO_CACHE_MS) return hit.repos;
  const repos = (await load()).sort((a, b) => (b.pushedAt ?? "").localeCompare(a.pushedAt ?? "") || a.repo.localeCompare(b.repo));
  m.set(rowId, { at: now.getTime(), repos });
  if (m.size > 1000) m.delete(m.keys().next().value as string);
  return repos;
}
export function forgetRepos(api: GitHubApi, rowId: string) { caches.get(api)?.delete(rowId); }
