#!/usr/bin/env node
// SPDX-License-Identifier: FSL-1.1-MIT
// A simple load test (SPEC §11: API p95 under 300 ms on a 500-card board). Not run in CI.
//
//   node scripts/load-test.mjs http://localhost:3000            # against a server on a fresh, empty database
//   LOAD_REQUESTS=400 LOAD_CONCURRENCY=8 node scripts/load-test.mjs http://localhost:3000
//
// It sets the server up through /api/setup (so the database must be empty), makes a board with 500 cards and an
// agent, then times the calls people and agents make most. Start the server with high per-IP budgets for the run
// (RATE_LIMIT_API_PER_MIN=100000 RATE_LIMIT_AGENT_PER_MIN=100000 RATE_LIMIT_AGENT_IP_PER_MIN=100000), or the limiter
// answers 429 before the numbers mean anything. Exits 1 when any p95 is 300 ms or more.
const base = (process.argv[2] || "http://localhost:3000").replace(/\/+$/, "");
const N = Number(process.env.LOAD_REQUESTS || 300), C = Number(process.env.LOAD_CONCURRENCY || 8), CARDS = Number(process.env.LOAD_CARDS || 500);
const P95_MS = 300;
let cookie = "";

async function call(method, path, body, headers = {}) {
  const r = await fetch(base + path, { method, headers: { origin: base, "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const set = r.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await r.text();
  if (r.status >= 400) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

async function setup() {
  const s = await call("POST", "/api/setup", { name: "Load Tester", email: "load@example.test", password: "a long passphrase for load", workspace: "Northwind Labs" });
  const ws = s.workspaceId;
  const { board } = await call("POST", `/api/workspaces/${ws}/boards`, { name: "Load board" });
  const full = await call("GET", `/api/boards/${board.id}`);
  const lists = full.lists.map((l) => l.id);
  const t0 = Date.now();
  for (let i = 0; i < CARDS; i += 10) {
    await Promise.all(Array.from({ length: Math.min(10, CARDS - i) }, (_, j) => call("POST", `/api/lists/${lists[(i + j) % lists.length]}/cards`, { title: `Card ${i + j + 1}: refund flow step` })));
  }
  console.log(`setup: ${CARDS} cards in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const after = await call("GET", `/api/boards/${board.id}`);
  const agent = await call("POST", `/api/workspaces/${ws}/agents`, { name: "Load agent", client: "rest" });
  return { ws, board, cards: after.cards, lists, token: agent.token };
}

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };

async function measure(name, fn, n = N) {
  const times = [];
  let i = 0, errors = 0;
  const worker = async () => { while (i < n) { const k = i++; const t = performance.now(); try { await fn(k); } catch (e) { errors++; if (errors < 3) console.error(name, e.message); } times.push(performance.now() - t); } };
  const t0 = performance.now();
  await Promise.all(Array.from({ length: C }, worker));
  const secs = (performance.now() - t0) / 1000;
  return { name, n: times.length, errors, rps: Math.round(times.length / secs), p50: Math.round(pct(times, 50)), p95: Math.round(pct(times, 95)), p99: Math.round(pct(times, 99)), max: Math.round(Math.max(...times)) };
}

const w = await setup();
const auth = { authorization: `Bearer ${w.token}` };
const results = [
  await measure("GET board (500 cards)", () => call("GET", `/api/boards/${w.board.id}`)),
  await measure("GET home", () => call("GET", `/api/workspaces/${w.ws}/home`)),
  await measure("GET search", (k) => call("GET", `/api/workspaces/${w.ws}/search?q=${encodeURIComponent(`refund ${k % 50}`)}`)),
  await measure("PATCH card title", (k) => call("PATCH", `/api/cards/${w.cards[k % w.cards.length].id}`, { title: `Card renamed ${k}` })),
  // people may create 600 cards an hour (the setup used 500 of them), so this one runs fewer times
  await measure("POST card", (k) => call("POST", `/api/lists/${w.lists[k % w.lists.length]}/cards`, { title: `Extra ${k}` }), Math.min(N, 90)),
  await measure("agent GET /api/v1/me/cards", () => call("GET", "/api/v1/me/cards", undefined, auth)),
  await measure("agent PATCH card (idempotent)", (k) => call("PATCH", `/api/v1/cards/${w.cards[k % w.cards.length].id}`, { title: `Agent edit ${k}` }, { ...auth, "idempotency-key": `load-${k}` })),
  await measure("agent MCP tools/list", (k) => call("POST", "/mcp", { jsonrpc: "2.0", id: k, method: "tools/list" }, { ...auth, accept: "application/json, text/event-stream" })),
];
console.log(`\n${N} requests per endpoint (POST card: 90), ${C} at a time, against ${base}\n`);
console.log("| Endpoint | n | errors | req/s | p50 ms | p95 ms | p99 ms | max ms |\n|---|---:|---:|---:|---:|---:|---:|---:|");
for (const r of results) console.log(`| ${r.name} | ${r.n} | ${r.errors} | ${r.rps} | ${r.p50} | ${r.p95} | ${r.p99} | ${r.max} |`);
const slow = results.filter((r) => r.p95 >= P95_MS || r.errors);
console.log(slow.length ? `\nFAIL: ${slow.map((r) => r.name).join(", ")}` : `\nOK: every p95 under ${P95_MS} ms`);
process.exit(slow.length ? 1 : 0);
