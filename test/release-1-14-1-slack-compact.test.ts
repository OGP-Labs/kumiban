// SPDX-License-Identifier: FSL-1.1-MIT
// 1.14.1: compact Slack messages. No "Open …" link buttons in any DM or channel post, one link per address in
// each item, and an item's meta line ends its own section (Slack draws a gap between blocks, never inside one). No network.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import type { SlackMessage } from "../src/server/notify/slack.ts";
import {
  answerPost, boardProposalPost, channelPost, chatReplyPost, commentPost, limitPost, mentionPost, minimalAnswer, minimalChannelPost, minimalChatReply,
  minimalComment, minimalMention, minimalNoticePost, minimalQuestionOne, minimalQuestionSeveral, minimalReminder, minimalUnpicked, noticePost,
  questionOne, questionSeveral, reminderPost, takeoverPost, testPost, unpickedPost,
} from "../src/server/notify/slack.ts";

const app = "https://kumiban.test", ws = "Northwind";
const card = { ref: "PAY-142", title: "Retries", url: `${app}/w/n/card/PAY-142` };
const dec = `${app}/w/n/decisions/D-12`, decisions = `${app}/w/n/decisions`;
const opts = [{ key: "A", label: "Exponential" }, { key: "B", label: "Fixed" }];
const q = { id: "00000000-0000-4000-8000-000000000001", num: "D-12", url: dec, title: "Retry?", asker: "Claude Code · Marek", board: "Payments", card, options: opts, ago: "just now" };

// every builder; "list": several items in one message, one section each
const single: [string, SlackMessage][] = [
  ["question-one", questionOne(q)],
  ["question-one, no options", questionOne({ ...q, options: [] })],
  ["answer", answerPost({ num: "D-23", answerer: "Ana Ruiz", url: dec, title: "Keep the limit?", option: "A · Keep boards limit, drop the card limit", note: null, asker: "Claude Code · Marek", board: "Kumiban", card })],
  ["answer, note", answerPost({ num: "D-23", answerer: "Ana Ruiz", url: dec, title: "Keep?", option: "A · Keep", note: "Go", asker: "x", board: "Kumiban", card })],
  ["mention", mentionPost({ actor: "Ana", verb: "mentioned you on", where: "PAY-142 Retries", url: card.url, excerpt: "hi", board: "Payments", ago: "now", replyUrl: `${card.url}?comment=1` })],
  ["comment, card", commentPost({ items: [{ actor: "Priya", excerpt: "Looks good" }], where: "PAY-142 Retries", url: card.url, replyUrl: card.url, board: "Payments", files: 0, ago: "now", card: true })],
  ["comment, decision", commentPost({ items: [{ actor: "Priya", excerpt: "a" }, { actor: "Ana", excerpt: "b" }], where: "D-12 Retry?", url: dec, replyUrl: dec, board: "Payments", files: 1, ago: "now", card: false })],
  ["chat-reply", chatReplyPost({ agent: "CC", excerpt: "Done.", from: "n/p · main", before: null, ago: "now", url: `${app}/w/n/chat` })],
  ["chat-session-switch", chatReplyPost({ agent: "CC", excerpt: "Yes.", from: "n/web · main", before: "n/p · fix", ago: "now", url: `${app}/w/n/chat` })],
  ["takeover", takeoverPost({ agent: "CC", url: dec, title: "Retry?", where: "n/p · main", why: "The session that asked has ended." })],
  ["unpicked", unpickedPost({ agent: "CC", decision: true, num: "D-12", card: "PAY-142", since: "15 min ago", lastSeen: "40 min ago", text: "A · Exponential", url: dec })],
  ["board-proposal", boardProposalPost({ agent: "CC", name: "API", prefix: "API", reason: "why", lists: ["To do"], repo: "n/api", expires: "Dec 17", url: `${app}/w/n/chat`, workspace: ws })],
  ["board-proposal, minimal", boardProposalPost({ agent: "CC", name: "API", prefix: "API", reason: null, lists: [], repo: null, expires: "Dec 17", url: `${app}/w/n/chat`, workspace: ws, minimal: true })],
  ["limit", limitPost({ headline: "CC hit its spending limit", items: [{ text: "CC hit its spending limit", url: `${app}/w/n/agents/cc` }], url: `${app}/w/n/agents/cc` })],
  ["notice, one", noticePost({ headline: "Ana gave you PAY-142", items: [{ text: "PAY-142", title: "", url: card.url }], url: card.url })],
  ["channel, card", channelPost({ label: "Card moved", where: "PAY-142 Retries", url: card.url, context: ["Payments", "Doing", "Ana"] })],
  ["channel, decision", channelPost({ label: "Question withdrawn", where: "Retry?", url: dec, context: ["D-12", "Payments", "PAY-142"] })],
  ["test", testPost(app)],
  ["minimal question-one", minimalQuestionOne({ num: "D-12", asker: "CC", ref: "PAY-142", url: dec, workspace: ws })],
  ["minimal question-several", minimalQuestionSeveral({ count: 3, askers: ["CC"], url: decisions, workspace: ws })],
  ["minimal answer", minimalAnswer({ num: "D-12", answerer: "Ana", agent: true, ref: "PAY-142", url: dec, workspace: ws })],
  ["minimal mention", minimalMention({ actor: "Ana", reply: false, ref: "PAY-142", decision: false, url: card.url, workspace: ws })],
  ["minimal comment", minimalComment({ actors: ["Ana", "Priya"], ref: "PAY-142", url: card.url, workspace: ws })],
  ["minimal chat-reply", minimalChatReply({ agent: "CC", url: `${app}/w/n/chat`, workspace: ws })],
  ["minimal reminder", minimalReminder({ count: 2, oldest: "2 h", url: decisions, workspace: ws })],
  ["minimal unpicked", minimalUnpicked({ agent: "CC", decision: true, ref: "D-12", url: dec, workspace: ws })],
  ["minimal notice", minimalNoticePost({ headline: "You have 2 new cards", url: decisions, workspace: ws })],
  ["minimal channel", minimalChannelPost({ label: "Card moved", ref: "PAY-142", url: card.url, workspace: ws })],
];
const list: [string, SlackMessage][] = [
  ["question-several", questionSeveral([q, { ...q, url: `${dec}3` }, { ...q, url: `${dec}4` }], decisions)],
  ["reminder", reminderPost([{ id: q.id, options: opts, url: dec, title: "T", asker: "A", board: "B", waiting: "2 h" }, { url: `${dec}3`, title: "U", asker: "A", board: "B", waiting: "1 h" }], app, decisions)],
  ["notice, several", noticePost({ headline: "2 cards are yours", items: [{ text: "PAY-1", title: "One", url: `${app}/w/n/card/PAY-1` }, { text: "PAY-2", title: "Two", url: `${app}/w/n/card/PAY-2` }], url: `${app}/w/n/cards` })],
  ["limit, several", limitPost({ headline: "2 agents hit their spending limit", items: [{ text: "A", url: `${app}/a` }, { text: "B", url: `${app}/b` }], url: `${app}/w/n/agents` })],
];
const designs = fs.readdirSync("design/slack").filter((f) => f.endsWith(".json")).flatMap((f): [string, SlackMessage][] => {
  const j = JSON.parse(fs.readFileSync(`design/slack/${f}`, "utf8"));
  return j.messages ? Object.entries(j.messages as Record<string, SlackMessage>).map(([k, m]) => [`design ${f} ${k}`, m]) : [[`design ${f}`, j as SlackMessage]];
});

type Block = { type: string; text?: { text: string }; elements?: { type: string; text?: { text: string } | string; url?: string; action_id?: string }[] };
const buttons = (m: SlackMessage) => (m.blocks as Block[]).flatMap((b) => (b.type === "actions" ? b.elements ?? [] : []));
const textOf = (b: Block) => b.text?.text ?? (b.elements ?? []).map((e) => (typeof e.text === "string" ? e.text : "")).join("\n");
const links = (s: string) => [...s.matchAll(/<([^|>]+)\|/g)].map((x) => x[1] as string);

test("no Open … link button in any Slack message, built or designed; actions blocks are never empty", () => {
  for (const [name, m] of [...single, ...list, ...designs]) {
    for (const e of buttons(m)) assert.ok(!(e.url && typeof e.text === "object" && /^Open\b/.test(e.text.text)), `${name}: ${JSON.stringify(e)}`);
    for (const b of m.blocks as Block[]) if (b.type === "actions") assert.ok((b.elements ?? []).length > 0, `${name}: empty actions`);
    assert.doesNotMatch(JSON.stringify(m), /"action_id":"open(_card|_decision|_decisions|_chat)?"/, name);
  }
});

test("one link per address in each item: a one-item message as a whole, a list message per section", () => {
  for (const [name, m] of [...single, ...designs.filter(([n]) => !/question-several|reminder/.test(n))]) {
    const all = (m.blocks as Block[]).flatMap((b) => links(textOf(b)));
    assert.equal(new Set(all).size, all.length, `${name}: ${all.join(", ")}`);
  }
  for (const [name, m] of [...list, ...designs.filter(([n]) => /question-several|reminder/.test(n))]) {
    for (const b of m.blocks as Block[]) { const l = links(textOf(b)); assert.equal(new Set(l).size, l.length, `${name}: ${l.join(", ")}`); }
  }
  // the card ref stays linked only when the title links somewhere else
  const same = answerPost({ num: "", answerer: "A", url: card.url, title: "T", option: null, note: null, asker: "x", board: "B", card });
  assert.equal(links((same.blocks[0] as Block).text!.text).length, 1);
});

test("the meta line ends the item's section: no context block straight after it", () => {
  const compact = ["answer", "answer, note", "mention", "comment, card", "comment, decision", "chat-reply", "chat-session-switch", "takeover", "channel, card", "channel, decision"];
  for (const [name, m] of single.filter(([n]) => compact.includes(n) || n.startsWith("minimal"))) {
    assert.ok(!(m.blocks as Block[]).some((b) => b.type === "context"), `${name}: ${m.blocks.map((b) => b.type).join(",")}`);
  }
  const a = (single.find(([n]) => n === "answer")![1].blocks[0] as Block).text!.text;
  assert.equal(a, `*Ana Ruiz* answered *<${dec}|Keep the limit?>*\n*A · Keep boards limit, drop the card limit*\nD-23 · Asked by Claude Code · Marek · Kumiban · <${card.url}|PAY-142>`);
  const ch = (single.find(([n]) => n === "channel, decision")![1].blocks[0] as Block).text!.text;
  assert.equal(ch, `*Question withdrawn*\n*<${dec}|Retry?>*\nD-12 · Payments · PAY-142`);
});

test("buttons that do something stay: option buttons, Answer without options, Reply, Hand to another agent", () => {
  const ids = (n: string) => buttons(single.find(([x]) => x === n)![1]).map((e) => e.action_id);
  assert.deepEqual(ids("question-one"), ["answer_A", "answer_B"]);
  assert.deepEqual(ids("question-one, no options"), ["answer"]);
  assert.deepEqual(ids("mention"), ["reply"]);
  assert.deepEqual(ids("comment, card"), ["reply"]);
  assert.deepEqual(ids("unpicked"), ["hand_over"]);
});
