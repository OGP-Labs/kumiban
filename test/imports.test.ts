// SPDX-License-Identifier: FSL-1.1-MIT
// Import from Trello (SPEC "Import from Trello"): the fictional Northwind export imports with counts, order, labels,
// checklists and comment authors; a failure mid-board leaves no partial board; re-import is detected; permissions;
// Connect Trello through FakeTrello (files downloaded into storage, the token never sent anywhere else).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import { attachments, boards, cards, comments, notifications } from "../src/server/db/schema.ts";
import { copiedType, runImports } from "../src/server/imports/run.ts";
import { FakeTrello, httpTrello, parseBoard, summarise, NotTrello, TrelloAuthError, trelloHost } from "../src/server/imports/trello.ts";

const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/trello-northwind.json", import.meta.url), "utf8"));
const BOARD = FIXTURE.id as string;
const M = { ana: "mem00000000000000000001", lena: "mem00000000000000000002", tom: "mem00000000000000000003" };
const deps = (h: Awaited<ReturnType<typeof harness>>, trello?: FakeTrello) => ({ db: h.db, env: h.env, storage: h.storage, mailer: h.mailer, now: h.clock.now, trello: trello ?? null });

test("parseBoard normalises an export and refuses other JSON", () => {
  const b = parseBoard(FIXTURE);
  assert.equal(b.name, "Northwind Website");
  assert.equal(b.color, "#519839");
  assert.deepEqual(b.labels.map((l) => l.name), ["Design", "Bug", "Purple"]);
  assert.equal(b.comments.length, 2, "only commentCard actions");
  assert.deepEqual(b.cards.find((k) => k.name === "New pricing table")?.custom, [{ name: "Story points", value: "5" }, { name: "Team", value: "Web" }]);
  const s = summarise(b);
  assert.deepEqual(s.lists, ["Backlog", "Doing", "Done"]);
  assert.equal(s.cards, 4);
  assert.equal(s.archivedCards, 2);
  for (const bad of [null, [], { name: "x" }, { id: "1", name: "x", lists: [] }, "text"]) assert.throws(() => parseBoard(bad), NotTrello);
  assert.ok(trelloHost("https://trello.com/1/cards/x"));
  assert.ok(!trelloHost("https://trello.com.evil.test/x"));
  assert.ok(!trelloHost("http://trello.com/x"));
});

test("a JSON export imports fully: counts, order, labels, checklists, comment authors, links", async () => {
  const h = await harness();
  const { b, workspaceId: ws, user } = await setUp(h);
  const up = await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE });
  assert.equal(up.status, 201, JSON.stringify(up.json));
  const draft = up.json.import;
  assert.equal(draft.status, "draft");
  assert.equal(draft.trelloBoards[0].cards, 4);
  const ana = draft.members.find((m: { id: string }) => m.id === M.ana);
  assert.equal(ana.match, user.id, "matched by email");
  assert.equal(draft.members.find((m: { id: string }) => m.id === M.lena).match, null);

  const st = await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD], people: { [M.ana]: { kind: "user", userId: user.id }, [M.lena]: { kind: "none" }, [M.tom]: { kind: "invite", role: "member" } } });
  assert.equal(st.status, 202, JSON.stringify(st.json));
  assert.ok(h.mailer.last("tom@northwind.example.test"), "Tom was invited");
  assert.ok(linkToken(h, "tom@northwind.example.test", "invite"));
  assert.equal(await runImports(deps(h)), 1);

  const done = (await b.get(`/api/imports/${draft.id}`)).json.import;
  assert.equal(done.status, "done");
  assert.equal(done.counts.boards, 1);
  assert.equal(done.counts.cards, 4);
  assert.equal(done.counts.lists, 3);
  assert.equal(done.counts.labels, 3);
  assert.equal(done.counts.checklists, 2);
  assert.equal(done.counts.comments, 2);
  assert.ok(done.skipped.some((s: string) => /archived card/.test(s)));
  assert.ok(done.skipped.some((s: string) => /Custom fields added to 1 card description/.test(s)));
  assert.ok(done.skipped.some((s: string) => /Power-Up data/.test(s)));
  assert.ok(done.skipped.some((s: string) => /Lena Park/.test(s)));
  const boardId = done.boards[0].boardId;

  const bd = (await b.get(`/api/boards/${boardId}`)).json;
  assert.equal(bd.board.visibility, "workspace");
  assert.equal(bd.board.starred, false);
  assert.deepEqual(bd.lists.map((l: { name: string }) => l.name), ["Backlog", "Doing", "Done"]);
  const inList = (name: string) => { const l = bd.lists.find((x: { name: string }) => x.name === name); return bd.cards.filter((k: { listId: string }) => k.listId === l.id).sort((x: { position: string }, y: { position: string }) => (x.position < y.position ? -1 : 1)).map((k: { title: string }) => k.title); };
  assert.deepEqual(inList("Backlog"), ["Homepage hero copy", "New pricing table"], "card order kept");
  const hero = bd.cards.find((k: { title: string }) => k.title === "Homepage hero copy");
  assert.equal(hero.ref, `${bd.board.prefix}-1`);
  assert.equal(hero.ownerId, user.id);
  assert.deepEqual(hero.labelIds.map((id: string) => bd.labels.find((l: { id: string }) => l.id === id).name).sort(), ["Design", "Purple"]);
  const footer = bd.cards.find((k: { title: string }) => k.title === "Fix footer links");
  assert.equal(footer.dueDate, "2026-12-10");
  assert.equal(footer.done, true);
  assert.equal(footer.ownerId, null, "Tom isn't here yet");
  assert.ok(hero.description.includes("[Moodboard](https://www.example.test/moodboard)"), "link attachment kept as a link");
  assert.ok(hero.description.includes("[hero-brief.pdf]("), "upload without a Trello token kept as a link");
  assert.ok(!hero.description.includes("Open in Trello"), "the Trello link is a card link, not description text");
  const pricing = bd.cards.find((k: { title: string }) => k.title === "New pricing table");
  assert.ok(pricing.description.startsWith("Three plans") && pricing.description.includes("- Story points: 5"));

  const cd = (await b.get(`/api/cards/${hero.id}`)).json;
  assert.deepEqual(cd.links.map((l: { url: string; title: string; kind: string; addedById: string }) => [l.url, l.title, l.kind, l.addedById]), [["https://trello.com/c/NwCard01", "Original Trello card", "trello", user.id]], "the original Trello card is a card link (SPEC §5.6)");
  const byBody = (t: string) => cd.comments.find((c: { body: string }) => c.body === t);
  assert.equal(byBody("First draft is in the doc.").authorId, user.id);
  assert.equal(byBody("First draft is in the doc.").source, "trello");
  assert.equal(byBody("First draft is in the doc.").createdAt, "2026-11-02T10:15:00.000Z", "original date");
  assert.equal(byBody("Can we shorten the second line?").authorName, "Lena Park");
  assert.equal(byBody("Can we shorten the second line?").authorId, null);
  const launch = (await b.get(`/api/cards/${bd.cards.find((k: { title: string }) => k.title === "Launch checklist").id}`)).json;
  assert.deepEqual(launch.checklists.map((c: { title: string }) => c.title), ["Before launch", "After launch"]);
  assert.deepEqual(launch.checklists[0].items.map((i: { text: string; done: boolean }) => [i.text, i.done]), [["Proofread pages", true], ["Check redirects", false], ["Turn on analytics", false]]);

  const [n] = await h.db.select().from(notifications).where(and(eq(notifications.userId, user.id), eq(notifications.type, "import")));
  assert.match(n!.text, /^Your Trello import is done: 1 board and 4 cards are ready\.$/);
  // it shows in the bell as its own type, from the system, unread
  const bell = (await b.get(`/api/workspaces/${ws}/notifications`)).json.notifications.filter((x: { type: string }) => x.type === "import");
  assert.equal(bell.length, 1);
  assert.equal(bell[0].read, false);
  assert.equal(bell[0].count, 1);
  const list = (await b.get(`/api/workspaces/${ws}/imports`)).json;
  assert.equal(list.imports.length, 1);
  assert.equal(list.imports[0].by, "Ana Ruiz");
  assert.equal(list.trello, null, "Connect Trello is off without TRELLO_API_KEY");
  await h.close();
});

test("archived cards come over when asked; re-import asks before making a copy", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h);
  const one = (await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).json.import;
  assert.equal((await b.post(`/api/imports/${one.id}/start`, { boardIds: [BOARD], includeArchived: true })).status, 202);
  await runImports(deps(h));
  const first = (await b.get(`/api/imports/${one.id}`)).json.import;
  assert.equal(first.counts.cards, 6);
  const bd = (await b.get(`/api/boards/${first.boards[0].boardId}`)).json;
  assert.equal(bd.lists.length, 3, "the closed list comes over archived");

  const two = (await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).json.import;
  assert.equal(two.trelloBoards[0].already.length, 1, "the dialog can warn before Import");
  const again = await b.post(`/api/imports/${two.id}/start`, { boardIds: [BOARD] });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, "already_imported");
  assert.equal(again.json.error.boards.length, 1);
  assert.equal((await b.post(`/api/imports/${two.id}/start`, { boardIds: [BOARD], copy: true })).status, 202);
  await runImports(deps(h));
  const rows = await h.db.select().from(boards).where(and(eq(boards.workspaceId, ws), eq(boards.trelloId, BOARD)));
  assert.equal(rows.length, 2, "a copy, on request");
  assert.equal((await b.post(`/api/imports/${two.id}/start`, { boardIds: [BOARD], copy: true })).status, 409, "started once");
  await h.close();
});

test("a failure mid-board leaves no partial board; Try again brings it over", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h);
  const before = (await h.db.select().from(boards).where(eq(boards.workspaceId, ws))).length;
  const draft = (await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).json.import;
  await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD] });
  await runImports(deps(h), { afterCard: (n) => { if (n === 3) throw new Error("Trello stopped answering"); } });
  const failed = (await b.get(`/api/imports/${draft.id}`)).json.import;
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "The import stopped.");
  assert.equal(failed.boards[0].status, "failed");
  assert.equal((await h.db.select().from(boards).where(eq(boards.workspaceId, ws))).length, before, "no board");
  assert.equal((await h.db.select().from(cards).where(eq(cards.workspaceId, ws))).length, 0, "no cards");
  assert.equal((await h.db.select().from(comments).where(eq(comments.workspaceId, ws))).length, 0, "no comments");
  const [n] = await h.db.select().from(notifications).where(eq(notifications.type, "import"));
  assert.match(n!.text, /stopped/);

  assert.equal((await b.post(`/api/imports/${draft.id}/retry`)).status, 202);
  await runImports(deps(h));
  const done = (await b.get(`/api/imports/${draft.id}`)).json.import;
  assert.equal(done.status, "done");
  assert.equal(done.counts.cards, 4);
  assert.equal((await b.post(`/api/imports/${draft.id}/retry`)).status, 409);
  await h.close();
});

test("errors: not a Trello export, empty export, people outside the workspace", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h);
  const bad = await b.post(`/api/workspaces/${ws}/imports/json`, { data: { hello: "world" } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, "not_trello");
  const huge = await b.post(`/api/workspaces/${ws}/imports/json`, { data: "x".repeat(41 * 1048576) });
  assert.equal(huge.status, 413, "over 40 MB is refused while reading, not after");
  const empty = await b.post(`/api/workspaces/${ws}/imports/json`, { data: { ...FIXTURE, cards: [] } });
  assert.equal(empty.json.error.code, "empty_export");
  const draft = (await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).json.import;
  const stranger = await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD], people: { [M.lena]: { kind: "user", userId: crypto.randomUUID() } } });
  assert.equal(stranger.status, 400);
  const noEmail = await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD], people: { [M.lena]: { kind: "invite", role: "member" } } });
  assert.equal(noEmail.status, 400, "Trello didn't share Lena's email");
  assert.equal((await b.post(`/api/imports/${draft.id}/start`, { boardIds: ["other"] })).status, 400);
  await h.close();
});

test("only the owner and admins import; outsiders get 404", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h);
  await b.post(`/api/workspaces/${ws}/invitations`, { email: "lena@example.test", role: "member" });
  const lena = browser(h, "203.0.113.9");
  assert.equal((await lena.post(`/api/invitations/${linkToken(h, "lena@example.test", "invite")}/accept`, { name: "Lena Park", password: "another long passphrase" })).status, 200);
  assert.equal((await lena.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).status, 403);
  assert.equal((await lena.get(`/api/workspaces/${ws}/imports`)).status, 403);
  const draft = (await b.post(`/api/workspaces/${ws}/imports/json`, { data: FIXTURE })).json.import;
  assert.equal((await lena.get(`/api/imports/${draft.id}`)).status, 404);
  assert.equal((await lena.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD] })).status, 404);
  const other = browser(h, "203.0.113.10");
  await other.post("/api/auth/signup", { name: "Tom Reed", email: "tom@example.test", password: "a third long passphrase" });
  assert.ok([401, 404].includes((await other.get(`/api/imports/${draft.id}`)).status), "someone outside the workspace never sees it");
  await h.close();
});

test("Connect Trello: lists boards, reads the picked one, downloads uploads into storage", async () => {
  const fake = new FakeTrello();
  fake.boardsById.set(BOARD, FIXTURE);
  const upload = FIXTURE.cards[1].attachments[0].url as string;
  fake.files.set(upload, { bytes: new TextEncoder().encode("%PDF-1.4 hi"), mime: "application/pdf" });
  const h = await harness({ trelloApiKey: "k".repeat(32) }, undefined, undefined, fake);
  const { b, workspaceId: ws } = await setUp(h);
  const cfg = (await b.get(`/api/workspaces/${ws}/imports`)).json;
  assert.match(cfg.trello.authorizeUrl, /^https:\/\/trello\.com\/1\/authorize\?.*scope=read/);
  const token = "t".repeat(64);
  assert.equal((await b.post(`/api/workspaces/${ws}/imports/trello/boards`, { token: "b".repeat(10) })).status, 400);
  const ls = await b.post(`/api/workspaces/${ws}/imports/trello/boards`, { token });
  assert.equal(ls.json.boards[0].name, "Northwind Website");
  const draft = (await b.post(`/api/workspaces/${ws}/imports/trello`, { token, boardIds: [BOARD] })).json.import;
  assert.equal(draft.source, "trello");
  await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD] });
  await runImports(deps(h, fake));
  const done = (await b.get(`/api/imports/${draft.id}`)).json.import;
  assert.equal(done.counts.attachments, 1);
  assert.equal(done.counts.links, 1, "the external link stays a link");
  const [f] = await h.db.select().from(attachments).where(eq(attachments.workspaceId, ws));
  assert.equal(f!.fileName, "hero-brief.pdf");
  assert.equal(f!.status, "ready");
  assert.equal(await h.storage.size(f!.storageKey), 11);
  assert.ok(!fake.calls.some((c) => c.includes("example.test")), "the token only goes to Trello");
  await h.close();
});

test("Connect Trello is off without a key, and a refused token says so", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h);
  assert.equal((await b.post(`/api/workspaces/${ws}/imports/trello/boards`, { token: "t".repeat(64) })).json.error.code, "trello_off");
  await h.close();
  const fake = new FakeTrello();
  const h2 = await harness({ trelloApiKey: "k".repeat(32) }, undefined, undefined, fake);
  const s2 = await setUp(h2);
  fake.boards = async () => { const { TrelloAuthError } = await import("../src/server/imports/trello.ts"); throw new TrelloAuthError("no"); };
  const r = await s2.b.post(`/api/workspaces/${s2.workspaceId}/imports/trello/boards`, { token: "t".repeat(64) });
  assert.equal(r.json.error.code, "trello_auth");
  await h2.close();
});

test("a copied file's type: the download's, else Trello's, else the extension; never a generic byte stream when one is known", () => {
  assert.equal(copiedType("application/octet-stream", "", "handoff.md"), "text/markdown");
  assert.equal(copiedType("application/octet-stream", null, "Shot.PNG"), "image/png");
  assert.equal(copiedType(null, "", "photo.jpeg"), "image/jpeg");
  assert.equal(copiedType("binary/octet-stream", "application/octet-stream", "data.csv"), "text/csv");
  assert.equal(copiedType("application/octet-stream", "image/webp", "no-extension"), "image/webp", "Trello's type wins over a generic download");
  assert.equal(copiedType("application/pdf; charset=binary", "image/png", "x.png"), "application/pdf", "a real download type stands");
  assert.equal(copiedType("application/octet-stream", "not a type", "logo.svg"), "application/octet-stream", "SVG and unknown stay generic");
  assert.equal(copiedType("", "Text/Plain", "x"), "text/plain");
});

test("Connect Trello: files Trello serves as application/octet-stream keep their real type", async () => {
  const fx = structuredClone(FIXTURE);
  const att = fx.cards[1].attachments as { id: string; name: string; url: string; bytes: number | null; mimeType: string; isUpload: boolean }[];
  att[0]!.name = "handoff.md";
  att[0]!.mimeType = "";
  att.push({ id: "att00000000000000000009", name: "screen.png", url: att[0]!.url.replace("att00000000000000000001", "att00000000000000000009").replace("hero-brief.pdf", "screen.png"), bytes: 4, mimeType: "", isUpload: true });
  const fake = new FakeTrello();
  fake.boardsById.set(BOARD, fx);
  fake.files.set(att[0]!.url, { bytes: new TextEncoder().encode("# Handoff"), mime: "application/octet-stream" });
  fake.files.set(att[2]!.url, { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mime: "application/octet-stream" });
  const h = await harness({ trelloApiKey: "k".repeat(32) }, undefined, undefined, fake);
  const { b, workspaceId: ws } = await setUp(h);
  const token = "t".repeat(64);
  const draft = (await b.post(`/api/workspaces/${ws}/imports/trello`, { token, boardIds: [BOARD] })).json.import;
  await b.post(`/api/imports/${draft.id}/start`, { boardIds: [BOARD] });
  await runImports(deps(h, fake));
  const rows = await h.db.select().from(attachments).where(eq(attachments.workspaceId, ws));
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.fileName, r.mime])), { "handoff.md": "text/markdown", "screen.png": "image/png" });
  await h.close();
});

test("httpTrello.boards counts each board's open cards with Trello's batch call, 10 boards a call", async () => {
  const ids = Array.from({ length: 12 }, (_, i) => `b${String(i).padStart(23, "0")}`);
  const seen: URL[] = [];
  const answer = (batch: (urls: string[]) => Response) => httpTrello((async (u: string | URL | Request) => {
    const url = new URL(String(u));
    seen.push(url);
    if (url.pathname === "/1/members/me/boards") return Response.json(ids.map((id, i) => ({ id, name: `Board ${i}`, prefs: { backgroundColor: "#112233" }, lists: [{ id: "l" }], members: [{ id: "m" }] })));
    if (url.pathname === "/1/batch") return batch(url.searchParams.get("urls")!.split(","));
    return new Response("", { status: 404 });
  }) as typeof fetch);
  const ok = (urls: string[]) => Response.json(urls.map((p) => { const n = ids.indexOf(/^\/boards\/([^/]+)\/cards\/open\?fields=id$/.exec(p)![1]!); return n === 5 ? { name: "NotFound", statusCode: 404 } : { 200: Array.from({ length: n }, (_, k) => ({ id: `c${k}` })) }; }));
  const list = await answer(ok).boards("k".repeat(32), "t".repeat(64));
  assert.deepEqual(list.map((b) => b.cards), [0, 1, 2, 3, 4, 0, 6, 7, 8, 9, 10, 11], "a board Trello couldn't count shows 0");
  assert.equal(list[3]!.lists, 1);
  assert.equal(list[3]!.members, 1);
  const boardsCall = seen.find((u) => u.pathname === "/1/members/me/boards")!;
  assert.equal(boardsCall.searchParams.get("cards"), null, "no nested cards on the board list");
  const batches = seen.filter((u) => u.pathname === "/1/batch").map((u) => u.searchParams.get("urls")!.split(",").length);
  assert.deepEqual(batches.sort(), [10, 2]);
  assert.ok(seen.every((u) => u.hostname === "api.trello.com"));

  seen.length = 0;
  const busy = await answer(() => new Response("rate limited", { status: 429 })).boards("k".repeat(32), "t".repeat(64));
  assert.equal(busy.length, 12, "a busy Trello still lists the boards");
  assert.ok(busy.every((b) => b.cards === 0));
  assert.equal(seen.filter((u) => u.pathname === "/1/batch").length, 2, "the calls already under way; none after");
  await assert.rejects(answer(() => new Response("", { status: 401 })).boards("k".repeat(32), "t".repeat(64)), TrelloAuthError);
});
