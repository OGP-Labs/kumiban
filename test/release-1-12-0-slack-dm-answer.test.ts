// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: answering a decision from its Slack DM. POST /api/slack/interactivity checks the Slack signature, maps
// the Slack user to a person through slack_links, answers through the app's own access rule and write
// (src/server/decision-answer.ts), writes the activity row with the person as actor and source "slack", and updates
// the message through response_url. A second click changes nothing. The fake Slack never touches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { activityEvents, cards, decisions } from "../src/server/db/schema.ts";
import { questionOne, reminderPost } from "../src/server/notify/slack.ts";
import { RESPONSE_URL, TEAM, ANA, BEN, sign, slackPost, world } from "./release-1-12-0-slack-dm-world.ts";
import type { W } from "./release-1-12-0-slack-dm-world.ts";

const APP = "http://kumiban.test";
// the decision DM the person got, as Slack echoes it back in the click payload
const sent = (dec: { id: string; title: string; options: { key: string; label: string }[] }) =>
  questionOne({ id: dec.id, url: `${APP}/w/x/decisions/D-1`, title: dec.title, asker: "Builder", board: "Payments", card: null, options: dec.options, ago: "just now" });
function click(w: W, user: string, decisionId: string, key: string, message = { text: "t", blocks: [] as Record<string, unknown>[] }, o: { ts?: number; sig?: string } = {}) {
  const payload = { type: "block_actions", team: { id: TEAM }, user: { id: user, team_id: TEAM }, response_url: RESPONSE_URL, actions: [{ action_id: `answer_${key}`, block_id: `kumiban_answer:${decisionId}`, value: `${decisionId}:${key}` }], message };
  return slackPost(w.h, "/api/slack/interactivity", `payload=${encodeURIComponent(JSON.stringify(payload))}`, { type: "application/x-www-form-urlencoded", ...o });
}
const lastResponse = (w: W) => w.fake.responses[w.fake.responses.length - 1];
const answeredActs = async (w: W, decisionId: string) => (await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.workspaceId, w.ws), eq(activityEvents.type, "decision_answered")))).filter((a) => a.payload.decisionId === decisionId);

test("signatures: a good one is accepted; a bad, missing or stale one is 401; without the Slack app it is 404", async () => {
  const w = await world();
  const dec = await w.ask(w.pay.id, null, w.anaId, "Retry strategy?");
  const body = "payload=" + encodeURIComponent(JSON.stringify({ type: "block_actions", team: { id: TEAM }, user: { id: ANA }, actions: [] }));
  const now = Math.floor(w.h.clock.now().getTime() / 1000);
  assert.equal((await slackPost(w.h, "/api/slack/interactivity", body, { type: "application/x-www-form-urlencoded" })).status, 200);
  assert.equal((await slackPost(w.h, "/api/slack/interactivity", body, { sig: sign(body, now, "another-secret") })).status, 401);
  assert.equal((await slackPost(w.h, "/api/slack/interactivity", body, { sig: "v0=00" })).status, 401);
  assert.equal((await slackPost(w.h, "/api/slack/interactivity", body, { ts: now - 6 * 60 })).status, 401); // signed, but 6 minutes old
  assert.equal((await slackPost(w.h, "/api/slack/events", "{}", { ts: now - 6 * 60 })).status, 401);
  assert.equal((await click(w, ANA, dec.id, "A", undefined, { sig: "v0=bad" })).status, 401);
  assert.equal((await w.decision(dec.id)).status, "open");
  const off = await world({ slack: false });
  assert.equal((await slackPost(off.h, "/api/slack/interactivity", body)).status, 404);
  assert.equal((await slackPost(off.h, "/api/slack/events", "{}")).status, 404);
});

test("a button answer resolves the decision as the linked person, writes one activity row with source slack, and swaps the buttons for the answer", async () => {
  const w = await world();
  const dec = await w.ask(w.pay.id, null, w.anaId, "Retry strategy?");
  const msg = sent(dec);
  assert.ok(msg.blocks.some((b) => b.block_id === `kumiban_answer:${dec.id}`));
  const r = await click(w, ANA, dec.id, "A", msg);
  assert.equal(r.status, 200);
  const after = await w.decision(dec.id);
  assert.deepEqual([after.status, after.answerOption, after.answeredByType, after.answeredById], ["resolved", "A", "user", w.anaId]);
  const acts = await answeredActs(w, dec.id);
  assert.equal(acts.length, 1);
  assert.deepEqual([acts[0]!.actorType, acts[0]!.actorId, acts[0]!.payload.option, acts[0]!.payload.label, acts[0]!.payload.source], ["user", w.anaId, "A", "Exponential", "slack"]);
  const res = lastResponse(w)!;
  assert.equal(res.url, RESPONSE_URL);
  assert.equal(res.msg.replace_original, true);
  const text = JSON.stringify(res.msg.blocks);
  assert.ok(!res.msg.blocks.some((b) => b.block_id === `kumiban_answer:${dec.id}`), "the option buttons are gone");
  assert.ok(!/answer_A|answer_B/.test(text));
  assert.match(text, /✓ Chosen: \*A · Exponential\* · Answered by Ana Ruiz/);
  // the rest of the message stays (the title, the context line; 1.14.1: no link buttons)
  assert.match(text, /Retry strategy\?/);
  assert.ok(res.msg.blocks.some((b) => b.type === "context" && !/Chosen/.test(JSON.stringify(b))));
});

test("a second click on an answered decision changes nothing and shows the existing answer; an answer from the app shows the same way", async () => {
  const w = await world();
  const dec = await w.ask(w.pay.id, null, w.anaId, "Retry strategy?");
  await click(w, ANA, dec.id, "A", sent(dec));
  const first = await w.decision(dec.id);
  w.h.clock.advance(60e3);
  const r = await click(w, ANA, dec.id, "B", sent(dec));
  assert.equal(r.status, 200);
  const again = await w.decision(dec.id);
  assert.deepEqual([again.answerOption, again.answeredAt?.toISOString(), again.updatedAt.toISOString()], ["A", first.answeredAt?.toISOString(), first.updatedAt.toISOString()]);
  assert.equal((await answeredActs(w, dec.id)).length, 1);
  assert.match(JSON.stringify(lastResponse(w)!.msg.blocks), /✓ Chosen: \*A · Exponential\* · Answered by Ana Ruiz/);
  // answered in the app, then clicked in an older reminder: the reminder shows that answer
  const dec2 = await w.ask(w.pay.id, null, w.anaId, "Refund fees?");
  assert.equal((await w.ana.post(`/api/decisions/${dec2.id}/answer`, { option: "B" })).status, 200);
  const reminder = reminderPost([{ id: dec2.id, options: dec2.options, url: APP, title: dec2.title, asker: "Builder", board: "Payments", waiting: "2 h" }], APP, APP);
  await click(w, ANA, dec2.id, "A", reminder);
  assert.equal((await w.decision(dec2.id)).answerOption, "B");
  const res = lastResponse(w)!;
  assert.match(JSON.stringify(res.msg.blocks), /✓ Chosen: \*B · Fixed\* · Answered by Ana Ruiz/);
  assert.match(JSON.stringify(res.msg.blocks), /Agents paused these cards/);
});

test("an unlinked Slack user gets an ephemeral 'connect Slack' message and nothing changes", async () => {
  const w = await world();
  const dec = await w.ask(w.pay.id, null, w.anaId, "Retry strategy?");
  assert.equal((await click(w, "U0STRANGER", dec.id, "A", sent(dec))).status, 200);
  const res = lastResponse(w)!;
  assert.deepEqual([res.msg.response_type, res.msg.replace_original], ["ephemeral", false]);
  assert.match(res.msg.text, /Connect Slack in Kumiban first/);
  assert.equal((await w.decision(dec.id)).status, "open");
});

test("a person who can't see the board can't answer (not found), and someone it isn't waiting on is refused", async () => {
  const w = await world();
  // waits on Ben, on a private board he isn't on (he was taken off it after it was asked)
  const hidden = await w.ask(w.sec.id, null, w.ben, "Secret question");
  await click(w, BEN, hidden.id, "A", sent(hidden));
  assert.equal(lastResponse(w)!.msg.response_type, "ephemeral");
  assert.equal(lastResponse(w)!.msg.text, "Decision not found.");
  assert.equal((await w.decision(hidden.id)).status, "open");
  // Ben sees PAY, but the decision waits on Ana
  const anas = await w.ask(w.pay.id, null, w.anaId, "Retry strategy?");
  await click(w, BEN, anas.id, "A", sent(anas));
  assert.match(lastResponse(w)!.msg.text, /Only the person it.s waiting on can answer it/);
  assert.equal((await w.decision(anas.id)).status, "open");
  assert.equal((await answeredActs(w, anas.id)).length + (await answeredActs(w, hidden.id)).length, 0);
});

test("refused while locked: an archived decision or card shows 'isn't open any more', maintenance answers nothing, an unknown option is refused", async () => {
  const w = await world();
  const archived = await w.ask(w.pay.id, null, w.anaId, "Archived one");
  await w.h.db.update(decisions).set({ archivedAt: w.h.clock.now() }).where(eq(decisions.id, archived.id));
  await click(w, ANA, archived.id, "A", sent(archived));
  assert.match(JSON.stringify(lastResponse(w)!.msg.blocks), /This decision isn't open any more\./);
  assert.equal((await w.decision(archived.id)).status, "open");
  const k = await w.card(w.pay.id, "Archived card", w.anaId);
  const onCard = await w.ask(w.pay.id, k.id, w.anaId, "On an archived card");
  await w.h.db.update(cards).set({ archivedAt: w.h.clock.now() }).where(eq(cards.id, k.id));
  await click(w, ANA, onCard.id, "A", sent(onCard));
  assert.match(JSON.stringify(lastResponse(w)!.msg.blocks), /isn't open any more/);
  assert.equal((await w.decision(onCard.id)).status, "open");
  const open = await w.ask(w.pay.id, null, w.anaId, "Open one");
  w.h.env.maintenance = true;
  try {
    await click(w, ANA, open.id, "A", sent(open));
    assert.match(lastResponse(w)!.msg.text, /down for maintenance/);
  } finally { w.h.env.maintenance = false; }
  assert.equal((await w.decision(open.id)).status, "open");
  await click(w, ANA, open.id, "Z", sent(open));
  assert.equal(lastResponse(w)!.msg.text, "That option isn't on this decision.");
  assert.equal((await w.decision(open.id)).status, "open");
});

test("decision DMs carry one button per option (none in minimal mode or without options); 'Something else' goes through the title link", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const options = Array.from({ length: 8 }, (_, i) => ({ key: String.fromCharCode(65 + i), label: `Option ${i} `.repeat(12) }));
  const m = questionOne({ id, url: APP, title: "T", asker: "A", board: "B", card: null, options, ago: "now" });
  const acts = m.blocks.find((b) => b.block_id === `kumiban_answer:${id}`) as { elements: { text: { text: string }; action_id: string; value: string; url?: string }[] };
  assert.equal(acts.elements.length, 8);
  assert.ok(acts.elements.every((e) => e.text.text.length <= 75 && !e.url && e.value.startsWith(`${id}:`)));
  assert.doesNotMatch(JSON.stringify(m.blocks), /"text":"Open /, "1.14.1: no Open buttons");
  const none = questionOne({ id, url: APP, title: "T", asker: "A", board: "B", card: null, options: [], ago: "now" });
  assert.ok(!none.blocks.some((b) => typeof b.block_id === "string"));
  // 1.15.5: no Answer link button; the title is the way in
  assert.ok(!none.blocks.some((b) => b.type === "actions"), "no actions block without options");
  assert.doesNotMatch(JSON.stringify(none.blocks), /"text":"Answer"/);
  assert.ok((none.blocks[0] as { text: { text: string } }).text.text.includes(`*<${APP}|T>*`), "the title links the decision");
});
