// SPDX-License-Identifier: FSL-1.1-MIT
// The Kumiban Slack app: the Web API behind an interface (a fake in tests), bot tokens encrypted at rest, request
// signatures, and the Block Kit DMs designed in design/slack/. Since 1.12.0 decision DMs carry one button per
// option, answered through POST /api/slack/interactivity (src/server/routes/slack-inbound.ts); everything else is a link.
// 1.14.1: compact: no "Open …" link buttons (the title or headline is the link), one link per address per item,
// and an item's meta line ends its own section instead of a context block, so Slack draws no gap above it.
// 1.12.0: also posts to workspace channels (src/server/slack-channels.ts): the workspace install asks for
// WORKSPACE_SCOPES, lists public channels and posts with chat.postMessage to a channel id.
import crypto from "node:crypto";

export interface SlackMessage { text: string; blocks: Record<string, unknown>[] }
export interface SlackInstall { teamId: string; teamName: string; botToken: string; botUserId: string | null; userId: string }
export interface SlackChannel { id: string; name: string }
export interface SlackChannelInfo extends SlackChannel { isPrivate: boolean; isArchived: boolean }
// a Web API failure: code is Slack's error ("channel_not_found", "ratelimited") or "http_<status>"; retryAfter (seconds)
// comes with a 429
export class SlackError extends Error {
  code: string; retryAfter: number | null;
  constructor(method: string, code: string, retryAfter: number | null = null) { super(`slack ${method}: ${code}`); this.code = code; this.retryAfter = retryAfter; }
}
// a person's own DMs (Settings › Notifications) and a workspace's channels (Settings › Slack)
export const PERSONAL_SCOPES = ["chat:write", "im:write", "users:read", "im:history"]; // im:history: 1.12.0, the DMs people send the app
export const WORKSPACE_SCOPES = ["chat:write", "chat:write.public", "channels:read"];
export interface SlackApi {
  // scopes: PERSONAL_SCOPES when left out
  authorizeUrl(o: { clientId: string; redirectUri: string; state: string; scopes?: string[] }): string;
  // exchange the OAuth code: the team, its bot token and the Slack user who clicked Allow
  oauthAccess(o: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<SlackInstall>;
  userName(token: string, userId: string): Promise<string>;
  // a DM from the app: chat.postMessage with the user's id as the channel
  postDm(token: string, userId: string, msg: SlackMessage): Promise<void>;
  revoke(token: string): Promise<void>;
  // 1.12.0: a message in a channel (chat:write, chat:write.public for public channels the app isn't in)
  postMessage(token: string, channel: string, msg: SlackMessage): Promise<void>;
  // one page of public channels (conversations.list, archived left out) and the cursor of the next page, "" at the end
  listChannels(token: string, cursor?: string): Promise<{ channels: SlackChannel[]; next: string }>;
  channelInfo(token: string, channel: string): Promise<SlackChannelInfo>;
  // 1.12.0: replace or follow up a message through the response_url of a button click (hooks.slack.com only)
  respond(responseUrl: string, msg: SlackResponse): Promise<void>;
}
export interface SlackResponse extends SlackMessage { replace_original?: boolean; response_type?: "ephemeral" | "in_channel" }

const API = "https://slack.com/api/";
export function httpSlack(fetchImpl: typeof fetch = fetch): SlackApi {
  const call = async (method: string, token: string | null, form: Record<string, string> | null, json?: unknown) => {
    const r = await fetchImpl(API + method, {
      method: "POST",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": json ? "application/json; charset=utf-8" : "application/x-www-form-urlencoded" },
      body: json ? JSON.stringify(json) : new URLSearchParams(form ?? {}).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 429) { await r.body?.cancel().catch(() => {}); throw new SlackError(method, "ratelimited", Number(r.headers.get("retry-after")) || 30); }
    if (r.status >= 500) { await r.body?.cancel().catch(() => {}); throw new SlackError(method, `http_${r.status}`); }
    const out = (await r.json()) as Record<string, unknown> & { ok?: boolean; error?: string };
    if (!out.ok) throw new SlackError(method, out.error ?? `http_${r.status}`);
    return out;
  };
  return {
    authorizeUrl: ({ clientId, redirectUri, state, scopes }) => `https://slack.com/oauth/v2/authorize?${new URLSearchParams({ client_id: clientId, scope: (scopes ?? PERSONAL_SCOPES).join(","), redirect_uri: redirectUri, state })}`,
    async oauthAccess({ clientId, clientSecret, code, redirectUri }) {
      const o = await call("oauth.v2.access", null, { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }) as { access_token?: string; bot_user_id?: string; team?: { id?: string; name?: string }; authed_user?: { id?: string } };
      if (!o.access_token || !o.team?.id || !o.authed_user?.id) throw new Error("slack oauth.v2.access: incomplete response");
      return { teamId: o.team.id, teamName: o.team.name ?? "Slack", botToken: o.access_token, botUserId: o.bot_user_id ?? null, userId: o.authed_user.id };
    },
    async userName(token, userId) {
      const o = await call("users.info", token, { user: userId }) as { user?: { name?: string; profile?: { display_name?: string } } };
      return o.user?.profile?.display_name || o.user?.name || "";
    },
    async postDm(token, userId, msg) { await call("chat.postMessage", token, null, { channel: userId, text: msg.text, blocks: msg.blocks, unfurl_links: false }); },
    async revoke(token) { await call("auth.revoke", token, {}); },
    // parse "none" and link_names off: Slack doesn't turn @channel, @here or @names in the text into mentions
    async postMessage(token, channel, msg) { await call("chat.postMessage", token, null, { channel, text: msg.text, blocks: msg.blocks, unfurl_links: false, unfurl_media: false, parse: "none", link_names: false }); },
    async listChannels(token, cursor) {
      const o = await call("conversations.list", token, { types: "public_channel", exclude_archived: "true", limit: "200", ...(cursor ? { cursor } : {}) }) as { channels?: { id?: string; name?: string }[]; response_metadata?: { next_cursor?: string } };
      return { channels: (o.channels ?? []).filter((c) => c.id && c.name).map((c) => ({ id: c.id as string, name: c.name as string })), next: o.response_metadata?.next_cursor ?? "" };
    },
    async channelInfo(token, channel) {
      const o = await call("conversations.info", token, { channel }) as { channel?: { id?: string; name?: string; is_private?: boolean; is_archived?: boolean } };
      if (!o.channel?.id) throw new SlackError("conversations.info", "channel_not_found");
      return { id: o.channel.id, name: o.channel.name ?? "", isPrivate: !!o.channel.is_private, isArchived: !!o.channel.is_archived };
    },
    async respond(responseUrl, msg) {
      if (!isResponseUrl(responseUrl)) throw new Error("slack respond: not a Slack response_url");
      const r = await fetchImpl(responseUrl, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(msg), signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`slack respond: ${r.status}`);
    },
  };
}

// tests: records every DM and channel post and never touches the network
export class FakeSlack implements SlackApi {
  dms: { token: string; userId: string; msg: SlackMessage }[] = [];
  posts: { token: string; channel: string; msg: SlackMessage }[] = [];
  // public channels, in pages of `pageSize`; errors: what the next posts throw, one per post (then they succeed)
  channels: SlackChannelInfo[] = [{ id: "C0GENERAL", name: "general", isPrivate: false, isArchived: false }, { id: "C0RELEASES", name: "releases", isPrivate: false, isArchived: false }];
  pageSize = 100;
  listCalls = 0;
  errors: SlackError[] = [];
  scopes: string[] | undefined;
  revoked: string[] = [];
  install: SlackInstall = { teamId: "T0NORTHWND", teamName: "Northwind Labs", botToken: "fake-bot-token", botUserId: "B0KUMIBAN", userId: "U0ANARUIZ" };
  fail = false;
  authorizeUrl({ clientId, redirectUri, state, scopes }: { clientId: string; redirectUri: string; state: string; scopes?: string[] }) { this.scopes = scopes; return `https://slack.test/oauth?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}&scope=${(scopes ?? PERSONAL_SCOPES).join(",")}`; }
  async oauthAccess(o: { code: string }) { if (o.code !== "good-code") throw new Error("invalid_code"); return { ...this.install }; }
  async userName() { return "ana"; }
  async postDm(token: string, userId: string, msg: SlackMessage) { if (this.fail) throw new Error("slack down"); this.dms.push({ token, userId, msg }); }
  async revoke(token: string) { this.revoked.push(token); }
  async postMessage(token: string, channel: string, msg: SlackMessage) { const e = this.errors.shift(); if (e) throw e; this.posts.push({ token, channel, msg }); }
  async listChannels(_token: string, cursor?: string) {
    this.listCalls++;
    const open = this.channels.filter((c) => !c.isPrivate && !c.isArchived), at = cursor ? Number(cursor) : 0;
    return { channels: open.slice(at, at + this.pageSize).map(({ id, name }) => ({ id, name })), next: at + this.pageSize < open.length ? String(at + this.pageSize) : "" };
  }
  async channelInfo(_token: string, channel: string) { const c = this.channels.find((x) => x.id === channel); if (!c) throw new SlackError("conversations.info", "channel_not_found"); return { ...c }; }
  responses: { url: string; msg: SlackResponse }[] = [];
  async respond(url: string, msg: SlackResponse) { if (this.fail) throw new Error("slack down"); this.responses.push({ url, msg }); }
}
// a button click's response_url: https on hooks.slack.com, nothing else (the payload is signed, but never fetch elsewhere)
export const isResponseUrl = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" && x.hostname === "hooks.slack.com"; } catch { return false; } };

/* ---------- bot tokens at rest: AES-256-GCM, "v1.<iv>.<tag>.<data>" ---------- */
export function seal(key: Buffer, plain: string) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}
export function open(key: Buffer, sealed: string) {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("not a sealed token");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

// requests from Slack: v0 HMAC of "v0:<timestamp>:<body>", at most 5 minutes old
export function verifySlack(secret: string, ts: string | undefined, sig: string | undefined, rawBody: string, now: Date) {
  if (!ts || !sig || !/^\d+$/.test(ts) || Math.abs(now.getTime() / 1000 - Number(ts)) > 300) return false;
  const want = "v0=" + crypto.createHmac("sha256", secret).update(`v0:${ts}:${rawBody}`).digest("hex");
  return want.length === sig.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}

/* ---------- Block Kit messages (design/slack/) ---------- */
// mrkdwn: escape &, <, > in anything a person or agent wrote; link text also can't hold "|"
export const mx = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const lx = (s: string) => mx(s).replace(/\|/g, "¦");
const link = (url: string, label: string) => `<${url}|${lx(label)}>`;
const quote = (s: string) => s.replace(/\s+$/g, "").split("\n").map((l) => `>${mx(l)}`).join("\n");
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text } });
const context = (text: string) => ({ type: "context", elements: [{ type: "mrkdwn", text }] });
const button = (text: string, url: string, action_id: string, primary = false) => ({ type: "button", text: { type: "plain_text", text }, url, action_id, ...(primary ? { style: "primary" } : {}) });
// the item's meta line ("D-12 · Asked by … · Board · PAY-142"), the last line of its section: since 1.14.1 not a
// context block, because Slack puts a gap between any two blocks and only lines of one text stack without one
const meta = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const actions = (...els: Record<string, unknown>[]) => ({ type: "actions", elements: els });

// num: the decision number, "D-12" (SPEC §11e item 13), first in the context line; empty when there is none
// id: the decision's uuid, carried in the option buttons' values (never in a link); without it, no buttons
// waitingOn: who it waits on, for a channel post (1.14.1); left out in the DM to that person, which says "you"
export interface AskItem { waitingOn?: string; id?: string; num?: string; url: string; title: string; asker: string; board: string; card: { ref: string; title: string; url: string } | null; options: { key: string; label: string; recommended?: boolean }[]; ago: string }
export function questionOne(q: AskItem): SlackMessage {
  const blocks: Record<string, unknown>[] = [section(`*${mx(q.asker)}* is waiting on ${q.waitingOn ? `*${mx(q.waitingOn)}*` : "you"}\n*${link(q.url, q.title)}*`)];
  if (q.options.length) blocks.push(section(q.options.map((o) => `${mx(o.key)} · ${mx(o.label)}${o.recommended ? "  _agent’s pick_" : ""}`).join("\n")));
  const opts = optionButtons(q);
  if (opts) blocks.push(opts);
  blocks.push(context([q.num ? mx(q.num) : null, mx(q.board), q.card ? link(q.card.url, `${q.card.ref} ${q.card.title}`) : null, `asked ${q.ago}`].filter(Boolean).join(" · ")));
  // 1.14.1: no Open buttons; the title links the decision and the context line the card. Without option buttons
  // the one action left is Answer; with them, "Something else" (a note) is answered through the title link.
  if (!opts) blocks.push(actions(button("Answer", q.url, "answer", true)));
  return { text: `${q.asker} is waiting on ${q.waitingOn ?? "you"}: ${q.title}`, blocks };
}
// decisionsUrl: the workspace's Decisions page (/w/<short>/decisions, SPEC §11g item 12)
export function questionSeveral(list: AskItem[], decisionsUrl: string): SlackMessage {
  const head = `${list.length} new questions for you`;
  // 1.12.0: one section per question, each followed by its option buttons
  const rows = list.slice(0, 10).flatMap((q, i) => withButtons(section(`${i + 1}. *${link(q.url, q.title)}*\n      Asked by ${mx(q.asker)} · ${mx(q.board)}`), q));
  if (list.length > 10) rows.push(section(`…and ${list.length - 10} more in Kumiban`));
  // 1.14.1: the headline links the Decisions page instead of an Open Decisions button
  return { text: head, blocks: [section(`*${link(decisionsUrl, head)}*`), ...rows] };
}
export function answerPost(a: { num?: string; answerer: string; url: string; title: string; option: string | null; note: string | null; asker: string; board: string; card: { ref: string; url: string } | null }): SlackMessage {
  const lines = [`*${mx(a.answerer)}* answered *${link(a.url, a.title)}*`];
  if (a.option) lines.push(`*${mx(a.option)}*`);
  if (a.note) lines.push(quote(cut(a.note, 600)));
  // 1.14.1: the meta line closes the same section (no gap between blocks), and no Open decision button
  lines.push(meta([a.num ? mx(a.num) : null, `Asked by ${mx(a.asker)}`, mx(a.board), a.card && a.card.url !== a.url ? link(a.card.url, a.card.ref) : a.card ? mx(a.card.ref) : null]));
  return { text: `${a.answerer} answered: ${a.title}`, blocks: [section(lines.join("\n"))] };
}
export function mentionPost(m: { actor: string; verb: "mentioned you on" | "replied to you on" | "replied on" | "commented on"; where: string; url: string; excerpt: string; board: string; ago: string; replyUrl: string }): SlackMessage {
  return {
    text: `${m.actor} ${m.verb} ${m.where}`,
    blocks: [section(`*${mx(m.actor)}* ${m.verb} *${link(m.url, m.where)}*${m.excerpt ? "\n" + quote(cut(m.excerpt, 600)) : ""}\n${meta([m.board, m.ago].filter(Boolean).map(mx))}`), actions(button("Reply", m.replyUrl, "reply", true))],
  };
}
export function reminderPost(list: { id?: string; url: string; title: string; asker: string; board: string; waiting: string; options?: { key: string; label: string }[] }[], appUrl: string, decisionsUrl: string): SlackMessage {
  const n = list.length, head = n === 1 ? "1 decision is waiting on you" : `${n} decisions are waiting on you`;
  // 1.12.0: one section per decision, each followed by its option buttons
  const rows = list.slice(0, 10).flatMap((d, i) => withButtons(section(`${i + 1}. *${link(d.url, d.title)}*\n      ${mx(d.asker)} · ${mx(d.board)} · waiting ${d.waiting}`), d));
  if (n > 10) rows.push(section(`…and ${n - 10} more in Kumiban`));
  return {
    text: head,
    blocks: [section(`*${link(decisionsUrl, head)}.* Agents paused these cards until you answer.`), ...rows, context(`Reminders come at most once an hour. <${appUrl}/settings/notifications|Change>`)],
  };
}
// design/slack/test.json: the "Send a test DM" button, and once right after connecting
export const testPost = (appUrl: string): SlackMessage => ({
  text: "Kumiban is connected. This is a test message.",
  blocks: [section("*Kumiban is connected.* :wave:\nThis is a test message. Questions for you, answers, mentions and reminders will arrive here, the way you set them in Kumiban."), context(`Change what you get in <${appUrl}/settings/notifications|Notification settings>. Kumiban sends you DMs and answers the ones you send it; it can’t read your channels.`)],
});
// design/slack/comment.json: comments on a card or decision you own; several within 5 minutes on one item are one message
export function commentPost(m: { items: { actor: string; excerpt: string }[]; where: string; url: string; replyUrl: string; board: string; files: number; ago: string; card: boolean }): SlackMessage {
  const last = m.items[m.items.length - 1] as { actor: string; excerpt: string }, n = m.items.length;
  const actors = [...new Set(m.items.map((x) => x.actor))];
  const who = actors.length === 1 ? mx(actors[0] as string) : `${mx(actors[0] as string)} and ${actors.length - 1} other${actors.length === 2 ? "" : "s"}`;
  const head = n === 1 ? `*${mx(last.actor)}* commented on *${link(m.url, m.where)}*` : `*${who}* left ${n} comments on *${link(m.url, m.where)}*`;
  const quotes = (n === 1 ? [last] : m.items.slice(-3)).map((x) => (n === 1 ? quote(cut(x.excerpt, 600)) : `>*${mx(x.actor)}:* ${mx(cut(x.excerpt.replace(/\s+/g, " "), 200))}`)).join("\n");
  return {
    text: n === 1 ? `${last.actor} commented on ${m.where}` : `${n} new comments on ${m.where}`,
    blocks: [section(`${head}${quotes ? "\n" + quotes : ""}\n${meta([mx(m.board), m.files ? `${m.files} file${m.files === 1 ? "" : "s"} attached` : null, m.ago])}`), actions(button("Reply", m.replyUrl, "reply", true))],
  };
}
// design/slack/chat-reply.json and chat-session-switch.json: an agent replied while you were away
export function chatReplyPost(m: { agent: string; excerpt: string; from: string | null; before: string | null; ago: string; url: string }): SlackMessage {
  const sw = !!(m.from && m.before);
  return {
    text: sw ? `${m.agent} replied (now from ${m.from})` : `${m.agent} replied: ${cut(m.excerpt.replace(/\s+/g, " "), 150)}`,
    // 1.14.1: "chat" links the conversation instead of an Open chat button; the meta line ends the section
    blocks: [section(`*${mx(m.agent)}* replied in ${link(m.url, "chat")}\n${quote(cut(m.excerpt, 600))}\n${sw ? `Now replying from *${mx(m.from as string)}* (before: ${mx(m.before as string)})` : meta([m.from ? `From ${mx(m.from)}` : null, m.ago])}`)],
  };
}
// design/slack/takeover.json: only to the person asked, while the decision is open, once per decision
export function takeoverPost(m: { agent: string; url: string; title: string; where: string; why: string }): SlackMessage {
  return {
    text: `${m.agent} picked up its question in another session`,
    blocks: [section(`*${mx(m.agent)}* picked up *${link(m.url, m.title)}* in *${mx(m.where)}*\n${mx(m.why)}`)],
  };
}

/* ---------- minimal content (design/slack/minimal.json, SPEC §11d item 27) ---------- */
// Who did what, card ids, counts and a link button; never titles, card or board names, quotes, answers, options or
// repositories. takeover and chat-session-switch aren't sent in this mode; test.json is unchanged.
// 1.14.1: one section, no Open button: "Kumiban" in the last line is the link
const minimalNote = (workspace: string, url: string, num?: string) => `${num ? `${mx(num)} · ` : ""}${mx(workspace)} keeps notifications short. Details are in ${link(url, "Kumiban")}.`;
function minimalPost(text: string, line: string, workspace: string, url: string, num?: string): SlackMessage {
  return { text, blocks: [section(`${line}\n${minimalNote(workspace, url, num)}`)] };
}
const names = (xs: string[]) => { const u = [...new Set(xs)]; return u.length <= 2 ? u.join(" and ") : `${u.slice(0, -1).join(", ")} and ${u[u.length - 1]}`; };
export function minimalQuestionOne(q: { num?: string; asker: string; ref: string | null; url: string; workspace: string }): SlackMessage {
  const on = q.ref ? ` on ${q.ref}` : "";
  return minimalPost(`${q.asker} asked you a decision${on}`, `*${mx(q.asker)}* asked you a decision${q.ref ? ` on *${mx(q.ref)}*` : ""}`, q.workspace, q.url, q.num);
}
export function minimalQuestionSeveral(q: { count: number; askers: string[]; url: string; workspace: string }): SlackMessage {
  return minimalPost(`${q.count} decisions are waiting on you`, `*${q.count} decisions* are waiting on you, from ${mx(names(q.askers))}`, q.workspace, q.url);
}
export function minimalAnswer(a: { num?: string; answerer: string; agent: boolean; ref: string | null; url: string; workspace: string }): SlackMessage {
  const what = `answered your${a.agent ? " agent’s" : ""} question`;
  return minimalPost(`${a.answerer} ${what}${a.ref ? ` on ${a.ref}` : ""}`, `*${mx(a.answerer)}* ${what}${a.ref ? ` on *${mx(a.ref)}*` : ""}`, a.workspace, a.url, a.num);
}
export function minimalMention(m: { actor: string; reply: boolean; ref: string | null; decision: boolean; url: string; workspace: string }): SlackMessage {
  const verb = m.reply ? "replied to you" : "mentioned you", where = m.ref ? ` on ${m.ref}` : m.decision ? " on a decision" : " in chat";
  return minimalPost(`${m.actor} ${verb}${where}`, `*${mx(m.actor)}* ${verb}${m.ref ? ` on *${mx(m.ref)}*` : where}`, m.workspace, m.url);
}
export function minimalComment(m: { actors: string[]; ref: string | null; url: string; workspace: string }): SlackMessage {
  const n = m.actors.length, u = [...new Set(m.actors)], where = m.ref ?? "a decision", whereMd = m.ref ? `*${mx(m.ref)}*` : "a decision";
  const who = u.length === 1 ? u[0] as string : `${u[0] as string} and ${u.length - 1} other${u.length === 2 ? "" : "s"}`;
  return n === 1
    ? minimalPost(`${who} commented on ${where}`, `*${mx(who)}* commented on ${whereMd}`, m.workspace, m.url)
    : minimalPost(`${n} new comments on ${where}`, `*${mx(who)}* left ${n} comments on ${whereMd}`, m.workspace, m.url);
}
export function minimalChatReply(m: { agent: string; url: string; workspace: string }): SlackMessage {
  return minimalPost(`${m.agent} replied in chat`, `*${mx(m.agent)}* replied in chat`, m.workspace, m.url);
}
export function minimalReminder(m: { count: number; oldest: string; url: string; workspace: string }): SlackMessage {
  const head = m.count === 1 ? "1 decision is waiting on you" : `${m.count} decisions are waiting on you`;
  const line = m.count === 1 ? `*1 decision* is waiting on you. It has waited ${mx(m.oldest)}.` : `*${m.count} decisions* are waiting on you. The oldest has waited ${mx(m.oldest)}.`;
  return minimalPost(head, line, m.workspace, m.url);
}
// design/slack/unpicked.json (SPEC §11e item 12): nobody picked up your answer or chat message in 15 minutes. Link buttons
// only; the hand-off itself happens in Kumiban. minimal (minimal.json "unpicked"): who, D-12 or "your message", a link.
export function unpickedPost(u: { agent: string; decision: boolean; num: string; card: string | null; since: string; lastSeen: string; text: string; url: string }): SlackMessage {
  const what = u.decision ? `You answered ${[u.num ? `*${mx(u.num)}*` : "", u.card ? `on *${mx(u.card)}*` : ""].filter(Boolean).join(" ") || "a decision"}` : `You wrote to *${mx(u.agent)}*`;
  const blocks: Record<string, unknown>[] = [section(`*No session of ${mx(u.agent)} has picked this up*\n${what} ${mx(u.since)}. It was last seen ${mx(u.lastSeen)}.`)];
  if (u.text) blocks.push(section(quote(cut(u.text, 600))));
  blocks.push(actions(button("Hand to another agent", u.url, "hand_over", true))); // 1.14.1: no Open in Kumiban (same address)
  blocks.push(context("Nothing to do if you’d rather wait. We send this once."));
  return { text: `No session of ${u.agent} has picked up your ${u.decision ? "answer" : "message"}`, blocks };
}
export function minimalUnpicked(u: { agent: string; decision: boolean; ref: string; url: string; workspace: string }): SlackMessage {
  const what = u.decision ? `your answer${u.ref ? ` on *${mx(u.ref)}*` : ""}` : "your message";
  return minimalPost(`No session of ${u.agent} has picked this up`, `*No session of ${mx(u.agent)}* has picked up ${what}`, u.workspace, u.url);
}
// design/slack/board-proposal.json: your own agent proposes a board (SPEC §11d item 30). A link button only: creating
// it needs Kumiban (Edit first is a form). minimal (design/slack/minimal.json "board-proposal"): who, and a link.
export function boardProposalPost(m: { agent: string; name: string; prefix: string; reason: string | null; lists: string[]; repo: string | null; expires: string; url: string; workspace: string; minimal?: boolean }): SlackMessage {
  const btn = (text: string) => actions({ type: "button", text: { type: "plain_text", text }, url: m.url, style: "primary" });
  if (m.minimal) return {
    text: `${m.agent} proposes a new board`,
    blocks: [section(`*${mx(m.agent)}*, your agent, proposes a new board\n${minimalNote(m.workspace, m.url)}`)],
  };
  const blocks: Record<string, unknown>[] = [section(`*${mx(m.agent)}*, your agent, proposes a new board\n*${mx(m.name)}*  \`${mx(m.prefix)}-1, ${mx(m.prefix)}-2…\``)];
  if (m.reason) blocks.push(section(quote(cut(m.reason, 200))));
  blocks.push(context([`Lists: ${mx(m.lists.join(", "))}`, m.repo ? `Repository: ${mx(m.repo)}` : null, `Expires ${mx(m.expires)}`].filter(Boolean).join(" · ")));
  blocks.push(btn("Review in Kumiban"));
  return { text: `${m.agent} proposes a board: ${m.name}`, blocks };
}

/* ---------- workspace channel posts (1.12.0) ---------- */
// design/slack/ has no channel messages yet: decision.created, decision.answered and comment.created reuse the DMs'
// question-one, answer and comment layouts (src/server/slack-posts.ts); the other events, which have no DM, use this one:
// the event's name from Settings (EVENT_LABEL), the card or decision linked, then a meta line (no button since 1.14.1).
// The answer and comment layouts, and every minimal post, also come out of these helpers.
// 1.14.1: one section (the context line closes it), no Open card / Open decision button
export function channelPost(m: { label: string; where: string; url: string; context: string[] }): SlackMessage {
  return { text: `${m.label}: ${m.where}`, blocks: [section(`*${mx(m.label)}*\n*${link(m.url, m.where)}*${m.context.length ? "\n" + meta(m.context.map(mx)) : ""}`)] };
}
// minimal content for the workspace (SPEC §11d item 27): the event's name, the card id, and a link
export function minimalChannelPost(m: { label: string; ref: string | null; url: string; workspace: string }): SlackMessage {
  return minimalPost(m.ref ? `${m.label}: ${m.ref}` : m.label, `*${mx(m.label)}*${m.ref ? ` · *${mx(m.ref)}*` : ""}`, m.workspace, m.url);
}
/* ---------- answering from Slack (1.12.0) ---------- */
// Each option of a decision DM is a button (Slack allows 25 per actions block; a decision has at most 8 options).
// "Something else" needs a note, so it stays in Kumiban. The block is named after the decision, so the click handler
// can swap just that block for the answered line, whichever message (question-one, question-several, reminder) holds it.
export const ANSWER_BLOCK = "kumiban_answer:";
const MAX_BUTTONS = 25;
const plain = (s: string, n: number) => cut(s.replace(/\s+/g, " ").trim(), n);
export function optionButtons(d: { id?: string | undefined; options?: { key: string; label: string }[] | undefined }): Record<string, unknown> | null {
  const opts = (d.options ?? []).slice(0, MAX_BUTTONS);
  if (!d.id || !opts.length) return null;
  return { type: "actions", block_id: ANSWER_BLOCK + d.id, elements: opts.map((o) => ({ type: "button", text: { type: "plain_text", text: plain(`${o.key} · ${o.label}`, 75) }, action_id: `answer_${o.key}`, value: `${d.id}:${o.key}` })) };
}
const withButtons = (row: Record<string, unknown>, d: { id?: string | undefined; options?: { key: string; label: string }[] | undefined }) => { const b = optionButtons(d); return b ? [row, b] : [row]; };
// the answered line that replaces the buttons: the option chosen and who answered, or why it can't be answered
export function answeredLine(a: { option: string | null; by: string | null } | { closed: true }): string {
  if ("closed" in a) return "This decision isn't open any more.";
  return `✓ Chosen: *${mx(a.option ?? "Answered")}*${a.by ? ` · Answered by ${mx(a.by)}` : ""}`;
}
// the clicked message with the decision's buttons swapped for the answered line; other blocks stay as they were
export function answeredMessage(blocks: Record<string, unknown>[], text: string, decisionId: string, line: string): SlackResponse {
  return { replace_original: true, text, blocks: blocks.map((b) => (b.block_id === ANSWER_BLOCK + decisionId ? context(line) : b)) };
}
// a reply only the clicker sees, leaving the message as it is
export const ephemeral = (line: string): SlackResponse => ({ replace_original: false, response_type: "ephemeral", text: line, blocks: [section(line)] });

/* ---------- 1.12.0: cards assigned to you, cards you're on moving list, due dates, your agent's spending limit ---------- */
// built ahead of a design: the headline (the bell text, or a count) linked, then one line per item with its link.
// Minimal content: the headline (no titles or list names) and the minimal note's link.
export function noticePost(m: { headline: string; items: { text: string; title: string; url: string }[]; url: string }): SlackMessage {
  const rows = m.items.slice(0, 10).map((x) => `• ${link(x.url, x.text)}${x.title ? ` · ${mx(x.title)}` : ""}`);
  if (m.items.length > 10) rows.push(`…and ${m.items.length - 10} more in Kumiban`);
  // 1.14.1: the headline links where the Open in Kumiban button went; the list stays in the same section
  return { text: m.headline, blocks: [section(`*${link(m.url, m.headline)}*${m.items.length > 1 || m.items[0]?.title ? "\n" + rows.join("\n") : ""}`)] };
}
// SPEC §11i item 9: the spending-limit DM (design/slack/agent-limit.json): what happened, that Kumiban doesn't
// set the limit; the headline links Manage agent, or for several agents Agents above a list (as the agent-limit email)
export function limitPost(m: { headline: string; items: { text: string; url: string }[]; url: string }): SlackMessage {
  if (m.items.length <= 1) return { text: m.headline, blocks: [section(`*${link(m.url, m.headline)}*\nIt reached the limit set where it runs, so it stopped working. It carries on when the limit resets or you raise it there. Kumiban doesn’t set or charge for this limit.`)] };
  const rows = m.items.slice(0, 10).map((x) => `• ${link(x.url, x.text)}`);
  if (m.items.length > 10) rows.push(`…and ${m.items.length - 10} more in Kumiban`);
  return { text: m.headline, blocks: [section(`*${link(m.url, m.headline)}*\nThey reached the limits set where they run, so they stopped working. Each carries on when its limit resets or you raise it there. Kumiban doesn’t set or charge for these limits.\n${rows.join("\n")}`)] };
}
export const minimalNoticePost = (m: { headline: string; url: string; workspace: string }): SlackMessage => minimalPost(m.headline, `*${mx(m.headline)}*`, m.workspace, m.url);
