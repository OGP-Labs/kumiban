// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: pure checks for card links: kind detection, the title from the URL alone, the PR URL matcher.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardLinkOf, githubPr, linkKind, linkLabel, linkTitle, parseLinkUrl } from "../src/shared/card-links.ts";

test("linkKind: recognised hosts and their subdomains; lookalikes and other sites are web", () => {
  const cases: [string, string][] = [
    ["https://github.com/acme/app/pull/12", "github"], ["https://www.github.com/acme", "github"],
    ["https://trello.com/c/AbC123/4-launch", "trello"], ["https://www.figma.com/file/x/Design", "figma"],
    ["https://acme.notion.site/Plan-1", "notion"], ["https://www.notion.so/Plan-1", "notion"],
    ["https://linear.app/acme/issue/PAY-142", "linear"], ["https://docs.google.com/document/d/1/edit", "gdocs"],
    ["https://acme.slack.com/archives/C1/p2", "slack"], ["https://example.com/a", "web"],
    ["https://github.com.evil.example/x", "web"], ["https://evil.example/?u=github.com", "web"], ["https://notgithub.com/x", "web"],
    ["not a url", "web"],
  ];
  for (const [u, k] of cases) assert.equal(linkKind(u), k, u);
  assert.equal(linkLabel("https://docs.google.com/x"), "Google Docs");
  assert.equal(linkLabel("https://www.example.com/x"), "example.com");
});

test("linkTitle: GitHub PR, issue and repository; otherwise host plus a short path", () => {
  assert.equal(linkTitle("https://github.com/acme/app/pull/123"), "acme/app #123");
  assert.equal(linkTitle("https://github.com/acme/app/pull/123/files"), "acme/app #123");
  assert.equal(linkTitle("https://github.com/acme/app/issues/45"), "acme/app #45");
  assert.equal(linkTitle("https://github.com/acme/app"), "acme/app");
  assert.equal(linkTitle("https://github.com/acme/app/"), "acme/app");
  assert.equal(linkTitle("https://github.com/acme/app/tree/main"), "github.com/acme/app/tree/main");
  assert.equal(linkTitle("https://www.example.com/"), "example.com");
  assert.equal(linkTitle("https://example.com/docs/setup"), "example.com/docs/setup");
  assert.equal(linkTitle("https://example.com/a%20b"), "example.com/a b");
  const long = linkTitle(`https://www.figma.com/file/${"x".repeat(30)}/Checkout-flow-for-the-new-plan`);
  assert.equal(long, "figma.com/file/…/Checkout-flow-for-the-new-plan");
  assert.ok(linkTitle(`https://example.com/a/${"y".repeat(300)}`).length <= 200);
});

test("githubPr: only GitHub pull request URLs", () => {
  assert.deepEqual(githubPr("https://github.com/acme/app/pull/7"), { repo: "acme/app", number: 7, title: "acme/app #7" });
  assert.equal(githubPr("https://github.com/acme/app/pull/7/commits?x=1#c")?.title, "acme/app #7");
  for (const bad of ["https://github.com/acme/app/issues/7", "http://github.com/acme/app/pull/7", "https://github.com/acme/app/pull/x",
    "https://github.com.evil.example/acme/app/pull/7", "https://evil.example/github.com/acme/app/pull/7", "https://github.com/acme/app/pull/7 extra"])
    assert.equal(githubPr(bad), null, bad);
});

test("parseLinkUrl and cardLinkOf: https only, no user info; titles trimmed or made from the URL", () => {
  for (const bad of ["http://example.com", "javascript:alert(1)", "ftp://example.com/x", "https://user:pw@example.com", "https://localhost/x", "", "https://exa mple.com", 42, null])
    assert.equal(parseLinkUrl(bad), null, String(bad));
  assert.equal(parseLinkUrl("example.com/x"), null);
  assert.equal(parseLinkUrl("example.com/x", { addScheme: true })?.toString(), "https://example.com/x");
  assert.equal(parseLinkUrl("http://example.com", { addScheme: true }), null);
  assert.deepEqual(cardLinkOf("https://github.com/acme/app/pull/9"), { url: "https://github.com/acme/app/pull/9", title: "acme/app #9", kind: "github" });
  assert.equal(cardLinkOf("https://example.com/x", "  Release   notes ")?.title, "Release notes");
  assert.equal(cardLinkOf("https://example.com/x", "   ")?.title, "example.com/x");
  assert.equal(cardLinkOf("https://example.com/x", "t".repeat(500))?.title.length, 200);
});
