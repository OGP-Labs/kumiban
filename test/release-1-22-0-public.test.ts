// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.0 public pages (SPEC §11m items 7 and 8): footer docs links open in a new tab, the app's first paint follows the
// system theme, the unsubscribe pages are the sign-in card and opening the link still changes nothing, the legal pages'
// phone Contents, and the sign-in states (Google error banner, reset lines, invalid invite card).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { readEnv } from "../src/server/env.ts";
import { landingHtml } from "../src/server/web.ts";
import { offlineHtml } from "../src/server/offline.ts";
import { unsubscribeTokens, userNotificationPrefs } from "../src/server/db/schema.ts";
import { APP_URL, harness, setUp } from "./helpers.ts";

const read = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("landing footer: Docs, MCP server and REST API open the repository's docs in a new tab only when SOURCE_URL is set", () => {
  const withRepo = landingHtml(readEnv({ APP_URL, SOURCE_URL: "https://git.example.test/team/kumiban" }), null);
  for (const label of ["Docs", "MCP server", "REST API"]) {
    const a = new RegExp(`<a href="https://git\\.example\\.test/team/kumiban/blob/main/docs/[^"]*" target="_blank" rel="noopener" style="color: var\\(--l-sub\\)">${label}</a>`);
    assert.match(withRepo, a, label);
  }
  const without = landingHtml(readEnv({ APP_URL }), null);
  for (const label of ["Docs", "MCP server", "REST API"]) assert.ok(without.includes(`<a href="#how" style="color: var(--l-sub)">${label}</a>`), `${label} stays an on-page anchor`);
  // the design's ↗ is CSS on footer links to http addresses; dark mode and the two theme colours are the design's
  assert.ok(withRepo.includes('footer a[href^="http"]::after{content:"\\2197"'));
  assert.ok(withRepo.includes('<meta name="theme-color" content="#F7F7F5" media="(prefers-color-scheme: light)">') && withRepo.includes('<meta name="theme-color" content="#111214" media="(prefers-color-scheme: dark)">'));
  assert.ok(withRepo.includes("--l-bg:light-dark(#F7F7F5,#111214)"));
});

test("app shell: color-scheme and a light-dark html background come before any stylesheet", () => {
  const html = read("src/web/index.html");
  const style = html.indexOf("<style>html{background:light-dark(#F7F7F5,#111214);color-scheme:light dark}</style>");
  assert.ok(html.includes('<meta name="color-scheme" content="light dark">') && style > 0);
  assert.ok(!/<link rel="stylesheet"/.test(html.slice(0, style)), "nothing styled loads before it");
});

test("offline page: still the sign-in card, from the shared card page", () => {
  const html = offlineHtml(null);
  assert.ok(html.includes('<main class="auth"><div class="acard">') && html.includes("<h1>You’re offline</h1>") && html.includes('id="again"'));
  assert.doesNotMatch(read("src/server/card-page.ts"), /Inter,system-ui/);
});

test("unsubscribe: opening the link asks and changes nothing; the pages are the sign-in card", async () => {
  const h = await harness();
  const { user } = await setUp(h);
  const { newToken, hashToken } = await import("../src/server/auth/tokens.ts");
  const tok = newToken(24);
  await h.db.insert(unsubscribeTokens).values({ userId: user.id, event: "mention", tokenHash: hashToken(tok), createdAt: h.clock.now() });
  const before = await h.db.select().from(userNotificationPrefs).where(eq(userNotificationPrefs.userId, user.id));
  const ask = await h.app.request(`/unsubscribe/${tok}`);
  assert.equal(ask.status, 200);
  const page = await ask.text();
  assert.ok(page.includes('<main class="auth"><div class="acard">'), "the sign-in card");
  assert.ok(page.includes("<h1>Stop these emails?</h1>"));
  assert.ok(page.includes("No more emails about <b>@mentions and replies</b> for <b>ana@example.test</b>. You’ll still see them in Kumiban."), "no Slack connected: Kumiban only");
  assert.ok(page.includes('<form method="post"><button type="submit" class="btn">Unsubscribe</button><a class="btn ghost" href="/app?settings=notifications">All notification settings</a></form>'));
  assert.ok(page.includes("Opening this link changed nothing. Security, billing and account emails can’t be turned off."));
  assert.deepEqual(await h.db.select().from(userNotificationPrefs).where(eq(userNotificationPrefs.userId, user.id)), before, "GET changed nothing");
  const [t] = await h.db.select().from(unsubscribeTokens).where(eq(unsubscribeTokens.tokenHash, hashToken(tok)));
  assert.equal(t?.usedAt, null);
  const off = await (await h.app.request(`/unsubscribe/${tok}`, { method: "POST" })).text();
  assert.ok(off.includes("<h1>You’re unsubscribed</h1>") && off.includes(`action="/unsubscribe/${tok}/undo"`) && off.includes('class="btn plain">Undo</button>'));
  const again = await (await h.app.request(`/unsubscribe/${tok}/undo`, { method: "POST" })).text();
  assert.ok(again.includes("You’ll get emails for <b>@mentions and replies</b> again."));
  const bad = await h.app.request("/unsubscribe/not-a-real-token-at-all");
  assert.equal(bad.status, 404);
  assert.ok((await bad.text()).includes('<span class="aico" aria-hidden="true"><svg') );
  await h.close();
});

test("legal pages on phones: Contents is a closed disclosure under the title and date", () => {
  const tsx = read("src/web/ui/legal.tsx"), css = read("src/web/ui/legal.css");
  assert.match(tsx, /Last updated[\s\S]*?<details className="lgtocm"><summary>Contents <span className="muted">· \{d\.sections\.length\} sections<\/span><\/summary><nav aria-label="Contents">\{links\}<\/nav><\/details>/);
  assert.ok(!/<details className="lgtocm" open/.test(tsx), "closed");
  assert.ok(css.includes("@media (max-width:760px){.lgtoc{display:none}.lgtocm{display:block;"));
  assert.ok(tsx.includes("Questions on GitHub") && tsx.includes(">On GitHub</a>"), "no contact address: GitHub");
});

test("sign-in states: Google error banner, reset lines, invalid invite card", () => {
  const tsx = read("src/web/ui/auth.tsx");
  assert.ok(tsx.includes('<div className="abanner bad" role="alert"><Icon n="warn" size={16} /><span>{text}</span></div>'));
  assert.ok(/<h1>Sign in to Kumiban<\/h1>\n\s*<GoogleError code=\{gerr\} \/>\n\s*<Google /.test(tsx), "above Continue with Google");
  for (const s of ["Signing in with Google didn’t work. Try again.", "Your Google account’s email address isn’t verified. Verify it with Google, or sign in with email.", "There’s no Kumiban account for that Google address. Sign-up is by invite: ask someone in your team to invite you."]) assert.ok(tsx.includes(s), s);
  assert.ok(tsx.includes("{resetFor ? `For ${resetFor}. ` : \"\"}You’ll be signed in here and signed out everywhere else."));
  assert.ok(tsx.includes('<p className="afoot">Link not working? <Link to="/forgot">Ask for a new one</Link></p>'));
  assert.ok(tsx.includes('<AuthCard sys><span className="aico bad"><Icon n="warn" size={22} /></span><h1>This invite link isn’t valid</h1><p className="asub">Check the link in the email, or ask for a new invite.</p>'));
  assert.ok(read("src/web/ui/auth.css").includes(".abanner.bad{background:var(--bad-bg);color:var(--bad-ink)}"));
});
