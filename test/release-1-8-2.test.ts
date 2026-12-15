// SPDX-License-Identifier: FSL-1.1-MIT
// 1.8.2: the chat opens on the latest message, pages in older messages when you scroll up (none lost between pages,
// even when many were sent in the same instant), and catches up when you come back to a tab left idle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { harness, setUp } from "./helpers.ts";
import { dmMessages } from "../src/server/db/schema.ts";

const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

test("1.8.2: older chat pages join up with no message lost or repeated", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const agentId = a.json.agent.id as string;
  const at = h.clock.now();
  await h.db.insert(dmMessages).values(Array.from({ length: 130 }, (_, i) => ({
    workspaceId: ws, agentId, userId: user.id, sender: "user" as const, body: `m${i}`, createdAt: new Date(at.getTime() + i),
  })));
  const p1 = (await owner.get(`/api/workspaces/${ws}/chat/${agentId}`)).json;
  assert.equal(p1.messages.length, 100);
  assert.equal(p1.more, true);
  assert.equal(p1.messages[0].body, "m30");
  const p2 = (await owner.get(`/api/workspaces/${ws}/chat/${agentId}?before=${p1.messages[0].id}`)).json;
  assert.equal(p2.messages.length, 30);
  assert.equal(p2.more, false);
  assert.equal(new Set([...p2.messages, ...p1.messages].map((m: { id: string }) => m.id)).size, 130);
  assert.deepEqual([p2.messages[0].body, p2.messages[29].body], ["m0", "m29"]);
  await h.close();
});

test("1.8.2: the chat jumps to the latest once the list is shown, and pages older messages in on scroll up", () => {
  const chat = src("web/ui/chat.tsx");
  // keyed on the newest message and on the list being on screen (the skeleton can still be up when messages arrive)
  assert.match(chat, /\}, \[newest, shown\]\);/);
  assert.match(chat, /loadOlderMessages<Conv>\(ws\.id, agentId, first\.id\)/);
  assert.match(chat, /if \(el\.scrollTop < 120\) loadOlder\(\);/);
  assert.match(chat, /\{older && <InlineLoad \/>\}/);
  // new-message animation is by id, so older pages added on top don't animate
  assert.match(chat, /!seen\.current\.has\(m\.id\)/);
  assert.match(src("web/integration/chat.ts"), /\?before=\$\{encodeURIComponent\(before\)\}/);
});

test("1.8.2: coming back to a tab hidden for a while refetches like a reconnect", () => {
  const live = src("web/integration/live.ts");
  assert.match(live, /addEventListener\("visibilitychange"/);
  assert.match(live, /Date\.now\(\) - hiddenAt > 30e3\) fire\(\{ type: "reset" \}\)/);
});

test("1.8.2: dropdowns are text-box controls like the prototype's .in.xsel, and the proposal sender line is a row", () => {
  // the prototype upgrades every select to a button with class "in xsel" (prototype/components/inputs.js)
  assert.match(readFileSync(new URL("../prototype/components/inputs.js", import.meta.url), "utf8"), /b\.className='in xsel'/);
  assert.match(src("web/ui/components/inputs.tsx"), /className=\{bare \? "xbare" : `in\$\{small \? " sm" : ""\}`\}/);
  assert.match(src("web/ui/styles/base.css"), /\.xsel>button\.in\.sm\{height:32px/);
  // the one-off 36px patches are gone now that every dropdown is 36px
  assert.doesNotMatch(src("web/ui/auth.css"), /\.obrow \.xsel>button/);
  assert.doesNotMatch(src("web/ui/consent.css"), /\.azform \.xsel>button/);
  // "Claude Code · Ana15:34": the sender line had no CSS, so the name and time touched
  assert.match(src("web/ui/proposal.css"), /\.propsender\{display:flex;align-items:center;gap:var\(--s-sm\)/);
});
