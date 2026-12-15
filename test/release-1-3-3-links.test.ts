// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.3 (SPEC §11g item 12): short addresses in every shown, copied or sent link. Boards are /w/<short>/b/PAY (no name
// slug), an agent's chat link is /w/<short>/agents/<slug>, Copy link toasts show the address without the scheme, a file
// link is the card's link with ?file=<name>, and Slack's "Open Decisions" buttons name the workspace. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentHref, boardHref, cardHref, chatHref, fileHref, hasUuid, linkCopied } from "../src/web/integration/paths.ts";
import { setOpenWs } from "../src/web/integration/ws-path.ts";
import { FakeSlack, questionSeveral, reminderPost } from "../src/server/notify/slack.ts";
import { deliverPending, sendReminders } from "../src/server/notify/deliver.ts";
import { DEFAULT_MATRIX } from "../src/server/notify/prefs.ts";

const SLACK = { clientId: "cid", clientSecret: "csecret", signingSecret: "ssecret", tokenKey: Buffer.alloc(32, 3) };

test("web links: board without a slug, agent chat on the agent's address, file links and the Copy link toast", () => {
  setOpenWs("northwind-labs");
  assert.equal(boardHref({ prefix: "pay" }), "/w/northwind-labs/b/PAY");
  assert.equal(boardHref({ prefix: "PAY" }, "?card=PAY-142"), "/w/northwind-labs/b/PAY?card=PAY-142");
  assert.equal(chatHref({ slug: "claude-code-ana" }), "/w/northwind-labs/agents/claude-code-ana");
  assert.equal(chatHref({ slug: "claude-code-ana" }), agentHref({ slug: "claude-code-ana" }));
  assert.equal(chatHref({ slug: "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b" }), "/w/northwind-labs/chat", "never a uuid");
  assert.equal(fileHref("PAY-142", "retry notes.txt"), "/w/northwind-labs/card/PAY-142?file=retry%20notes.txt");
  assert.equal(linkCopied(cardHref("PAY-142"), "kumiban.example"), "Link copied · kumiban.example/w/northwind-labs/card/PAY-142");
});

test("Slack builders: the Decisions headline links the address they are given (1.14.1: no Open Decisions button)", () => {
  const q = { url: "https://k.test/w/acme/decisions/D-1", title: "T", asker: "A", board: "B", card: null, options: [], ago: "now" };
  const btn = (m: { blocks: Record<string, unknown>[] }) => JSON.stringify(m.blocks[0]).match(/\*<([^|>]+)\|/)?.[1];
  assert.equal(btn(questionSeveral([q, q], "https://k.test/w/acme/decisions")), "https://k.test/w/acme/decisions");
  assert.equal(btn(reminderPost([{ url: q.url, title: "T", asker: "A", board: "B", waiting: "2 h" }], "https://k.test", "https://k.test/w/acme/decisions")), "https://k.test/w/acme/decisions");
});

async function world() {
  const fake = new FakeSlack();
  const h = await harness({ slack: SLACK }, undefined, fake);
  const { b: ana, workspaceId: ws } = await setUp(h);
  const slug = (await ana.get(`/api/workspaces/${ws}`)).json.workspace.slug as string;
  const r = await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const full = (await ana.get(`/api/boards/${r.json.board.id}`)).json;
  const k = (await ana.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Retries" })).json.card as { id: string; ref: string };
  const a = await ana.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  await ana.put(`/api/cards/${k.id}/agents/${a.json.agent.id}`);
  const st = await h.app.request("/api/slack/install", { headers: { cookie: ana.cookie } });
  const state = new URL(st.headers.get("location")!).searchParams.get("state")!;
  await h.app.request(`/api/slack/callback?code=good-code&state=${state}`, { headers: { cookie: `${ana.cookie}; kumiban_slack_state=${state}` } });
  const all = Object.fromEntries(Object.keys(DEFAULT_MATRIX).map((e) => [e, { email: true, slack: true }]));
  assert.equal((await ana.put("/api/me/notifications", { events: all, activeFrom: 0, activeTo: 0, timeZone: "UTC", weekdaysOnly: false })).status, 200);
  fake.dms.length = 0;
  let n = 0;
  const ask = async (question: string) => {
    const res = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${a.json.token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name: "ask_person", arguments: { card_id: k.ref, question, wait_seconds: 0 } } }) });
    assert.ok(!(await res.json()).result.isError);
  };
  return { h, slug, ask, fake, deps: { db: h.db, env: h.env, mailer: h.mailer, slack: h.slack } };
}
const urls = (h: H, fake: FakeSlack) => [...new Set(fake.dms.flatMap((x) => JSON.stringify(x.msg).match(/https?:\/\/[^\s"|<>\\]+/g) ?? []))].filter((u) => u.startsWith(h.env.appUrl) && !/unsubscribe|settings\/notifications/.test(u));

test("Slack DMs: several questions and the hourly reminder link the workspace's Decisions page", async () => {
  const w = await world();
  await w.ask("First?"); await w.ask("Second?"); await w.ask("Third?");
  await deliverPending(w.deps, w.h.clock.now());
  const several = w.fake.dms.find((x) => /new questions for you/.test(x.msg.text));
  assert.ok(several, w.fake.dms.map((x) => x.msg.text).join(" | "));
  assert.match(JSON.stringify(several.msg.blocks[0]), new RegExp(`<${w.h.env.appUrl}/w/${w.slug}/decisions\\|`));
  w.h.clock.advance(2 * 3600e3);
  await sendReminders(w.deps, w.h.clock.now());
  const rem = w.fake.dms.find((x) => /waiting on you/.test(x.msg.text));
  assert.ok(rem, w.fake.dms.map((x) => x.msg.text).join(" | "));
  assert.match(JSON.stringify(rem.msg.blocks[0]), new RegExp(`<${w.h.env.appUrl}/w/${w.slug}/decisions\\|`));
  const all = urls(w.h, w.fake);
  assert.ok(all.length > 0);
  for (const u of all) { assert.ok(u.startsWith(`${w.h.env.appUrl}/w/${w.slug}/`) || u === `${w.h.env.appUrl}/w/${w.slug}`, u); assert.equal(hasUuid(u), false, u); }
  await w.h.close();
});
