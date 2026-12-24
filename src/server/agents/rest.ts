// SPDX-License-Identifier: FSL-1.1-MIT
// The REST API for custom agents (SPEC §6.3): /api/v1 (and /v1), Authorization: Bearer <token>, the same operations
// and permission rules as the MCP tools. Writes take an Idempotency-Key: the first answer is replayed for 24 h.
import { Hono } from "hono";
import type { Context } from "hono";
import type { Deps } from "../http.ts";
import { ip } from "../http.ts";
import { idemLookup, idemStore } from "./idempotency.ts";
import type { Ag } from "./core.ts";
import { AgentError, addComment, agentForToken, boardsFor, createCard, getCard, hello, listCards, listMyCards, normRepo, openSession, parseInput, setWorking, sha256, touch, updateCard, uploadFile } from "./core.ts";
import { clientLabel } from "./oauth.ts";
import { askPerson, getDecision, peekInbox, readMessages, sendMessage, updateDecision } from "./decisions.ts";
import { bearer } from "./mcp.ts";
import { proposeBoard, proposalFor, proposalWait } from "../proposals.ts";
import { getMemory, listMemories, proposeMemory } from "../memory.ts";
import { logPath, safeError } from "../observe.ts";
import { clearCap, reportLimit } from "./limit.ts";

type V = { Variables: { ag: Ag; agent: { id: string; workspaceId: string } } };

export function restRoutes(d: Deps) {
  const app = new Hono<V>();
  app.use("*", async (c, next) => {
    c.header("cache-control", "no-store");
    // per IP first (it also slows token guessing), then per agent
    if (!(await d.limiter.take(`agent-ip:${ip(c)}`, d.env.rate.agentPerIp, 60e3))) { c.header("retry-after", "60"); return c.json({ error: { code: "rate_limited", message: `Too many requests: wait 60 seconds and try again (limit ${d.env.rate.agentPerIp} per minute).` } }, 429); }
    const found = await agentForToken(d, bearer(c));
    if (!found) { c.header("www-authenticate", "Bearer"); return c.json({ error: { code: "invalid_token", message: "The token is missing, expired or revoked." } }, 401); }
    c.set("agent", { id: found.agent.id, workspaceId: found.agent.workspaceId });
    if (!(await d.limiter.take(`agent:${found.agent.id}`, d.env.rate.agent, 60e3))) { c.header("retry-after", "60"); return c.json({ error: { code: "rate_limited", message: `Too many requests: wait 60 seconds and try again (limit ${d.env.rate.agent} per minute).` } }, 429); }
    await touch(found);
    // any call but reporting the limit means it runs again
    if (!/\/agents\/me\/limit$/.test(new URL(c.req.url).pathname)) await clearCap(d, found.agent);
    c.set("ag", { ...found, session: null, cache: {} });
    // base64 uploads are the biggest bodies: the file limit plus base64 overhead, nothing larger is read
    const maxBody = Math.ceil(d.env.maxUploadMb * 1048576 * 1.37) + 65536;
    if (Number(c.req.header("content-length") ?? 0) > maxBody) return c.json({ error: { code: "file_too_large", message: `The request is over the ${d.env.maxUploadMb} MB file limit. Upload big files by url.` } }, 413);
    const key = c.req.header("idempotency-key");
    if (!key || c.req.method === "GET") return next();
    if (key.length > 200) return c.json({ error: { code: "invalid", message: "Idempotency-Key is at most 200 characters." } }, 400);
    const a = found.agent;
    const fp = sha256(`${c.req.method} ${new URL(c.req.url).pathname} ${await c.req.text()}`);
    const hit = await idemLookup(d, a, key, fp);
    if (hit.kind === "conflict") return c.json({ error: { code: "idempotency_conflict", message: "This Idempotency-Key was used for a different request." } }, 409);
    if (hit.kind === "replay") { c.header("idempotent-replayed", "true"); return c.json(hit.response as object, hit.status as 200); }
    await next();
    if (c.res.status < 500) await idemStore(d, a, key, fp, c.res.status, await c.res.clone().json().catch(() => null));
  });

  const input = async (c: Context<V>, tool: string, extra: Record<string, unknown> = {}) => {
    let raw: unknown = {};
    if (c.req.method !== "GET") { try { raw = JSON.parse((await c.req.text()) || "{}"); } catch { throw new AgentError(400, "The request body isn't JSON."); } }
    return parseInput(tool, { ...(raw && typeof raw === "object" ? raw : {}), ...extra });
  };

  app.get("/me", async (c) => {
    const ag = c.get("ag"), a = ag.agent, bs = await boardsFor(ag);
    return c.json({ agent: { id: a.id, name: a.name, client: clientLabel(a.client), paused: a.paused, perms: { create: a.permCreate, move: a.permMove, edit: a.permEdit, post: a.permPost, archive: a.permArchive }, instructions: a.instructions || null },
      owner: { id: ag.owner.userId, name: ag.owner.name }, workspace_id: a.workspaceId, boards: bs.map((b) => ({ id: b.prefix, uuid: b.id, name: b.name })) });
  });
  app.get("/me/cards", async (c) => c.json(await listMyCards(c.get("ag"), parseInput("list_my_cards", { board_id: c.req.query("board_id"), include_done: c.req.query("include_done") === "true" ? true : undefined }))));
  // 1.6.1: list_cards for one board; labels repeat (?labels=a&labels=b) or are comma-separated
  app.get("/boards/:id/cards", async (c) => {
    const lbs = (c.req.queries("labels") ?? []).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
    return c.json(await listCards(c.get("ag"), parseInput("list_cards", { board_id: c.req.param("id"), list: c.req.query("list") || undefined, labels: lbs.length ? lbs : undefined, include_done: c.req.query("include_done") === "true" ? true : undefined })));
  });
  app.post("/hello", async (c) => {
    const ag = c.get("ag"), x = await input(c, "hello");
    ag.session = await openSession(d, ag.agent, `${ag.agent.id}:${normRepo(x.repo) ?? "default"}`, "rest");
    return c.json(await hello(ag, x));
  });
  app.post("/cards", async (c) => c.json(await createCard(c.get("ag"), await input(c, "create_card")), 201));
  app.get("/cards/:id", async (c) => c.json(await getCard(c.get("ag"), { card_id: c.req.param("id") })));
  app.patch("/cards/:id", async (c) => c.json(await updateCard(c.get("ag"), await input(c, "update_card", { card_id: c.req.param("id") }))));
  app.post("/cards/:id/comments", async (c) => c.json(await addComment(c.get("ag"), await input(c, "add_comment", { card_id: c.req.param("id") })), 201));
  app.post("/cards/:id/attachments", async (c) => c.json(await uploadFile(c.get("ag"), await input(c, "upload_file", { card_id: c.req.param("id") })), 201));
  app.post("/decisions", async (c) => c.json(await askPerson(c.get("ag"), await input(c, "ask_person", { wait_seconds: Number(c.req.query("wait") ?? 0) })), 201));
  app.get("/decisions/:id", async (c) => c.json(await getDecision(c.get("ag"), parseInput("get_decision", { decision_id: c.req.param("id"), wait_seconds: Math.min(Number(c.req.query("wait") ?? 0) || 0, 55) }))));
  app.post("/decisions/:id/messages", async (c) => c.json(await sendMessage(c.get("ag"), await input(c, "send_message", { decision_id: c.req.param("id") })), 201));
  app.patch("/decisions/:id", async (c) => c.json(await updateDecision(c.get("ag"), await input(c, "update_decision", { decision_id: c.req.param("id") }))));
  // board proposals: the same rules as propose_board; GET waits like get_decision (?wait=)
  app.post("/board-proposals", async (c) => { const out = await proposeBoard(c.get("ag"), await input(c, "propose_board")); return c.json(out, out.status === "pending" ? 201 : 200); });
  app.get("/board-proposals/:id", async (c) => {
    const ag = c.get("ag"), dec = await proposalFor(ag, c.req.param("id"));
    if (!dec) throw new AgentError(404, `Board proposal ${c.req.param("id")} not found or not visible to this agent.`);
    return c.json(await proposalWait(ag, dec, Math.min(Number(c.req.query("wait") ?? 0) || 0, 55)));
  });
  // shared memory (v1.3.0): the same rules as list_memories, get_memory and propose_memory
  app.get("/memory", async (c) => c.json(await listMemories(c.get("ag"), parseInput("list_memories", { board_id: c.req.query("board") || undefined }))));
  app.get("/memory/:id", async (c) => c.json(await getMemory(c.get("ag"), parseInput("get_memory", { memory_id: c.req.param("id") }))));
  app.post("/memory-proposals", async (c) => c.json(await proposeMemory(c.get("ag"), await input(c, "propose_memory")), 201));
  // the inbox (read_messages); GET /inbox is the same, for agents woken by their callback URL (v1.3.0)
  // 1.22.5: ?peek=1 reads what is new without taking anything (peekInbox; SPEC §6.3 "Peek")
  const inbox = async (c: Context<V>) => c.req.query("peek") === "1" ? c.json(await peekInbox(c.get("ag"), { repo: (c.req.query("repo") ?? "").slice(0, 300) || null })) : c.json(await readMessages(c.get("ag"), parseInput("read_messages", { since: c.req.query("since") || undefined, cards_since: c.req.query("cards_since") || undefined, wait: Math.min(Number(c.req.query("wait") ?? 0) || 0, 50) })));
  app.get("/messages", inbox);
  app.get("/inbox", inbox);
  app.post("/messages", async (c) => c.json(await sendMessage(c.get("ag"), await input(c, "send_message")), 201));
  app.put("/agents/me/limit", async (c) => c.json(await reportLimit(c.get("ag"), await input(c, "report_limit"))));
  app.put("/agents/me/working", async (c) => c.json(await setWorking(c.get("ag"), await input(c, "set_working"))));
  app.all("*", (c) => c.json({ error: { code: "not_found", message: "Not found." } }, 404));
  app.onError((e, c) => {
    if (e instanceof AgentError) return c.json({ error: { code: ({ 401: "invalid_token", 403: "forbidden", 404: "not_found", 409: "conflict", 413: "file_too_large", 429: "rate_limited" } as Record<number, string>)[e.status] ?? "invalid", message: e.message, ...(e.extra ?? {}) } }, e.status);
    const id = crypto.randomUUID().slice(0, 8);
    console.error(JSON.stringify({ level: "error", requestId: id, path: logPath(c.req.path), error: safeError(e, { stack: true }) }));
    return c.json({ error: { code: "server_error", message: "Something went wrong.", requestId: id } }, 500);
  });
  return app;
}
