// SPDX-License-Identifier: FSL-1.1-MIT
// Card Markdown as the prototype draws it (src/web/ui/lib/markdown.ts): mentions, task lists, heading levels and
// Recommendation blocks, all on the safe renderer's output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markMentions, renderInline, renderMarkdown } from "../src/web/ui/lib/markdown.ts";

test("@mentions are marked in text only, never inside attributes or code", () => {
  assert.equal(markMentions(renderMarkdown("hi @Ana and @Marek-N")), '<p>hi <span class="men">@Ana</span> and <span class="men">@Marek-N</span></p>\n');
  assert.ok(!markMentions(renderMarkdown("mail a@b.test")).includes("men"));
  assert.ok(!markMentions(renderMarkdown("`@Ana`")).includes("men"));
  const link = markMentions(renderMarkdown('[x](https://e.test "see @Ana")'));
  assert.ok(link.includes('title="see @Ana"'), link);
  assert.ok(!markMentions(renderMarkdown("<b>@Ana</b>")).includes("<b>"), "raw HTML stays escaped");
});

test("task items are a ul.mdtask with check boxes; plain lists stay plain", () => {
  const out = renderMarkdown("- [x] done\n- [ ] todo\n\nThen\n\n- plain");
  assert.ok(out.includes('<ul class="mdtask">\n<li class="on"><span class="mdck">✓</span>done</li>'), out);
  assert.ok(out.includes("<ul>\n<li>plain</li>"), out);
});

test("# headings render one rank down from the card title: h3, h4, h5", () => {
  assert.equal(renderMarkdown("# A\n## B\n### C"), "<h3>A</h3>\n<h4>B</h4>\n<h5>C</h5>\n");
});

test("a Recommendation: line becomes its own box in any Markdown", () => {
  const out = renderMarkdown("Intro\n\nRecommendation: ship **it**\n\nAfter");
  assert.ok(out.includes('<div class="mdrec" role="note"><span class="mdrec-h"><svg'), out);
  assert.ok(out.includes("Recommendation</span><div class=\"md\"><p>ship <strong>it</strong></p>"), out);
  assert.ok(out.startsWith("<p>Intro</p>") && out.includes("<p>After</p>"), out);
});

test("inline Markdown (decision option values) escapes raw HTML too", () => {
  const out = renderInline("<b onclick=x>hi</b> **bold** [x](javascript:alert(1))");
  assert.ok(!out.includes("<b "), out);
  assert.ok(out.includes("&lt;b onclick=x&gt;hi&lt;/b&gt;"), out);
  assert.ok(out.includes("<strong>bold</strong>"), out);
  assert.ok(!/href="javascript:/i.test(out), out);
});
