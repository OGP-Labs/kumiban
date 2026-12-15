// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Workspace › GitHub (owners and admins; v1.3.0): connect the Kumiban GitHub App to an organisation
// or account, see which one, disconnect; and the repository list the Linked repository picker offers. Repository
// picking only: no pull request status, no commit links. Off unless the server has the GitHub App variables.
import { Hono } from "hono";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, fail, limit } from "../http.ts";
import { boards, githubInstallations, users, workspaceMembers, workspaces } from "../db/schema.ts";
import { appJwt, cachedRepos, forgetRepos, signState, verifyState } from "../github.ts";
import { open, seal } from "../notify/slack.ts";
import { safeError } from "../observe.ts";
import { membership } from "./workspaces.ts";
import { visibleBoards } from "./boards.ts";

async function staff(c: C) {
  const m = await membership(c, c.req.param("id") ?? "");
  if (m.role !== "owner" && m.role !== "admin") fail(403, "forbidden", "Only the owner and admins can manage GitHub.");
  return m;
}
const configured = (c: C) => { const d = c.get("deps"); return d.env.github && d.github ? { env: d.env.github, api: d.github } : null; };
const off = (): never => fail(404, "github_off", "GitHub isn't set up on this server.");
async function installationOf(c: C, ws: string) {
  const [r] = await c.get("deps").db.select().from(githubInstallations).where(eq(githubInstallations.workspaceId, ws));
  return r ?? null;
}
// the installation's page on github.com, where its owner chooses the repositories the app can see
export function installationSettingsUrl(login: string, type: string, id: string): string | null {
  if (!/^\d{1,15}$/.test(id) || !/^[A-Za-z0-9-]{1,39}$/.test(login)) return null;
  return type === "User" ? `https://github.com/settings/installations/${id}` : `https://github.com/organizations/${login}/settings/installations/${id}`;
}
const redirectUri = (c: C) => `${c.get("deps").env.appUrl}/api/github/callback`;

export const githubRoutes = new Hono<AppEnv>()
  .get("/workspaces/:id/github", async (c) => {
    const m = await staff(c);
    const row = await installationOf(c, m.workspaceId);
    const [by] = row?.connectedBy ? await c.get("deps").db.select({ name: users.name }).from(users).where(eq(users.id, row.connectedBy)) : [];
    // SPEC §11g item 16: "Choose repositories on GitHub ↗" opens the installation's settings page; its id is
    // sealed at rest, so the server builds the address
    const g = configured(c);
    let settingsUrl: string | null = null;
    try { if (row && g) settingsUrl = installationSettingsUrl(row.accountLogin, row.accountType, open(g.env.tokenKey, row.installationIdEnc)); }
    catch { settingsUrl = null; } // a changed GITHUB_TOKEN_KEY can't open the id: the status still answers, without the link
    return c.json({ configured: !!g, connected: row ? { login: row.accountLogin, type: row.accountType, by: by?.name ?? null, at: row.updatedAt, settingsUrl } : null });
  })

  // Connect: the app's install page on github.com, with a state signed for this workspace and this person
  .get("/workspaces/:id/github/install", async (c) => {
    const m = await staff(c);
    const g = configured(c) ?? off();
    await limit(c, `github:${m.user.id}`, 30, 3600e3);
    return c.json({ url: g.api.installUrl(g.env.slug, signState(g.env.tokenKey, m.workspaceId, m.user.id, c.get("deps").now())) });
  })

  // Back from GitHub ("Request user authorization during installation" on): installation_id, code, state. The state
  // must be this person's, for a workspace they still own or administer; the installation must be one GitHub lists for
  // them, so a hand-made installation_id can't attach someone else's organisation, and they must administer its account
  // (the user account itself, or an admin of the organisation; 1.3.0 review).
  .get("/github/callback", async (c) => {
    const u = c.get("user"), d = c.get("deps"), q = c.req.query();
    if (!u) return c.redirect(`/signin?next=${encodeURIComponent("/app")}`, 302);
    const g = configured(c);
    const st = g && q.state ? verifyState(g.env.tokenKey, q.state, d.now()) : null;
    if (!g || !st || st.user !== u.id) return c.redirect("/app?settings=github&github=error", 302);
    const [m] = await d.db.select({ role: workspaceMembers.role, slug: workspaces.slug }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(workspaceMembers.workspaceId, st.ws), eq(workspaceMembers.userId, u.id)));
    if (!m || (m.role !== "owner" && m.role !== "admin")) return c.redirect("/app?settings=github&github=error", 302);
    const back = (r: "connected" | "denied" | "error" | "not_admin") => `/w/${encodeURIComponent(m.slug)}?settings=github&github=${r}`;
    if (q.error) return c.redirect(back("denied"), 302);
    if (!q.code || !/^\d{1,15}$/.test(q.installation_id ?? "")) return c.redirect(back("error"), 302);
    await limit(c, `github:${u.id}`, 30, 3600e3);
    try {
      const token = await g.api.userToken({ clientId: g.env.clientId, clientSecret: g.env.clientSecret, code: q.code, redirectUri: redirectUri(c) });
      const inst = (await g.api.userInstallations(token)).find((i) => String(i.id) === q.installation_id);
      if (!inst) return c.redirect(back("error"), 302);
      // only the account itself or an organisation admin connects it: a collaborator with read access to one of its
      // repositories also sees the installation, and must not attach the organisation to a workspace of their own
      if (!(await g.api.isAccountAdmin(token, inst))) {
        await audit(c, "github_connect_refused", { workspaceId: st.ws, target: inst.login });
        return c.redirect(back("not_admin"), 302);
      }
      const now = d.now(), enc = seal(g.env.tokenKey, String(inst.id));
      const [row] = await d.db.insert(githubInstallations).values({ workspaceId: st.ws, installationIdEnc: enc, accountLogin: inst.login, accountType: inst.type, connectedBy: u.id, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: githubInstallations.workspaceId, set: { installationIdEnc: enc, accountLogin: inst.login, accountType: inst.type, connectedBy: u.id, updatedAt: now } }).returning({ id: githubInstallations.id });
      forgetRepos(g.api, row!.id);
      await audit(c, "github_connected", { workspaceId: st.ws, target: inst.login });
      return c.redirect(back("connected"), 302);
    } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "github connect failed", error: safeError(e) }));
      return c.redirect(back("error"), 302);
    }
  })

  // Disconnect: Kumiban forgets the installation; the app stays installed on GitHub until someone uninstalls it there
  .delete("/workspaces/:id/github", async (c) => {
    const m = await staff(c);
    const row = await installationOf(c, m.workspaceId);
    if (!row) return c.json({ ok: true });
    await c.get("deps").db.delete(githubInstallations).where(and(eq(githubInstallations.id, row.id), eq(githubInstallations.workspaceId, m.workspaceId)));
    const g = configured(c);
    if (g) forgetRepos(g.api, row.id);
    await audit(c, "github_disconnected", { workspaceId: m.workspaceId, target: row.accountLogin });
    return c.json({ ok: true });
  })

  // The picker's GitHub rows: the installation's repositories (cached a minute), each with the board it is linked to in
  // this workspace ("a board you can't see" when it is private to others), so the picker disables linked ones
  .get("/workspaces/:id/github/repos", async (c) => {
    const m = await staff(c);
    const g = configured(c);
    if (!g) return c.json({ configured: false, account: null, repos: [] });
    const row = await installationOf(c, m.workspaceId);
    if (!row) return c.json({ configured: true, account: null, repos: [] });
    await limit(c, `github-repos:${m.workspaceId}`, 120, 60e3);
    const d = c.get("deps");
    let repos;
    try {
      repos = await cachedRepos(g.api, row.id, d.now(), async () => {
        const token = await g.api.installationToken(appJwt(g.env.appId, g.env.privateKey, d.now()), Number(open(g.env.tokenKey, row.installationIdEnc)));
        return g.api.installationRepos(token);
      });
    } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "github repos failed", error: safeError(e) }));
      return fail(503, "github_failed", "GitHub didn't answer. Try again in a moment, or type owner/name.");
    }
    const [linked, visible] = await Promise.all([
      d.db.select({ id: boards.id, name: boards.name, repo: boards.repo }).from(boards).where(and(eq(boards.workspaceId, m.workspaceId), sql`${boards.repo} is not null`, isNull(boards.deletedAt))),
      Promise.all([false, true].map((arch) => visibleBoards(d.db, m.workspaceId, { userId: m.user.id, role: m.role }, arch))).then((x) => x.flat()),
    ]);
    const seen = new Set(visible.map((b) => b.id));
    const board = (repo: string) => { const b = linked.find((x) => x.repo === repo); return b ? (seen.has(b.id) ? { id: b.id, name: b.name } : { id: null, name: "a board you can’t see" }) : null; };
    return c.json({ configured: true, account: { login: row.accountLogin, type: row.accountType }, repos: repos.map((r) => ({ repo: r.repo, private: r.private, board: board(r.repo) })) });
  });
