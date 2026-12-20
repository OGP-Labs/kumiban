// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.7: a full name with spaces is one mention chip; an agent replying to a person's mention is told to @mention them back
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { markMentions, renderMarkdown } from "../src/web/ui/lib/markdown.ts";

test("mentions: an agent's full name is one chip, longest name first, one word for anything unknown", () => {
  const names = ["Claude Code · Ana", "Ana Novak", "Ana"];
  assert.equal(markMentions(renderMarkdown("@Claude Code · Ana can you look?"), names), '<p><span class="men">@Claude Code · Ana</span> can you look?</p>\n');
  assert.equal(markMentions(renderMarkdown("thanks @Ana Novak!"), names), '<p>thanks <span class="men">@Ana Novak</span>!</p>\n');
  assert.equal(markMentions(renderMarkdown("hi @Ana and @Marek-N")), '<p>hi <span class="men">@Ana</span> and <span class="men">@Marek-N</span></p>\n');
  assert.ok(!markMentions(renderMarkdown("`@Claude Code · Ana`"), names).includes("men"), "code stays plain");
});

test("mentions: card comments pass the board's people and agents, and the agent hint asks for an @mention back", () => {
  assert.match(fs.readFileSync(new URL("../src/web/ui/card-detail.tsx", import.meta.url), "utf8"), /<MarkdownText text=\{c\.body\} mentions names=\{/);
  assert.match(fs.readFileSync(new URL("../src/server/agents/decisions.ts", import.meta.url), "utf8"), /reply with add_comment on the card, starting with @\$\{by\} so they're notified/);
});
