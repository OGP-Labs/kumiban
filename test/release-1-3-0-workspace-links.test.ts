// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: workspace short names on the server. Made at creation (numbered on a clash), changed in Settings ›
// Workspace (owner and admins), old names kept as aliases so their links work and nobody else can take them, a check
// that never says whose a name is, and /w/<ref> resolution that answers 404 alike for "no such" and "not yours".
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { auditLog, workspaceSlugAliases, workspaces } from "../src/server/db/schema.ts";

async function person(h: H, name: string, ip: string) {
  const b = browser(h, ip);
  const email = `${name.toLowerCase()}@example.test`;
  assert.equal((await b.post("/api/auth/signup", { name, email, password: "a long passphrase" })).status, 201);
  assert.equal((await b.post("/api/auth/verify", { token: linkToken(h, email, "verify") })).status, 200);
  return b;
}

test("short names: made from the name at creation, numbered on a clash, chosen ones kept", async () => {
  const h = await harness();
  const { b, workspaceId } = await setUp(h, { workspace: "Acme Labs" });
  assert.equal((await b.get(`/api/workspaces/${workspaceId}`)).json.workspace.slug, "acme-labs");
  const two = await b.post("/api/workspaces", { name: "Acme Labs" });
  assert.equal(two.json.workspace.slug, "acme-labs-2", "display names may repeat; short names don't");
  const mine = await b.post("/api/workspaces", { name: "Whatever", slug: "Acme-Design" });
  assert.equal(mine.json.workspace.slug, "acme-design", "lowercased");
  const taken = await b.post("/api/workspaces", { name: "Again", slug: "acme-design" });
  assert.equal(taken.status, 409);
  assert.equal(taken.json.error.field, "slug");
  assert.match(taken.json.error.message, /acme-design is taken\. Try acme-design-2\./);
  assert.equal((await b.post("/api/workspaces", { name: "Bad", slug: "a" })).status, 400);
  const me = await b.get("/api/me");
  assert.deepEqual(me.json.workspaces.map((w: { slug: string }) => w.slug).sort(), ["acme-design", "acme-labs", "acme-labs-2"]);
  // the suggestion before a workspace exists (onboarding)
  assert.equal((await b.get("/api/workspace-slugs/check?name=Acme%20Labs")).json.slug, "acme-labs-3");
});

test("short names: a rename keeps old links working and the old name reserved; only owner and admins", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h, { workspace: "Northwind" });
  const raj = await person(h, "Raj", "203.0.113.9");
  const rw = await raj.post("/api/workspaces", { name: "Raj's team" });
  // the check: free, taken (never whose), invalid; "taken" looks the same to a member and to anyone else
  assert.deepEqual((await b.get(`/api/workspace-slugs/check?slug=northwind-hq&for=${ws}`)).json, { slug: "northwind-hq", ok: true });
  assert.deepEqual((await b.get(`/api/workspace-slugs/check?slug=northwind&for=${ws}`)).json, { slug: "northwind", ok: true }, "its own name is fine");
  const outside = (await raj.get("/api/workspace-slugs/check?slug=northwind")).json;
  assert.deepEqual(outside, { slug: "northwind", ok: false, reason: "taken", suggestion: "northwind-2" });
  assert.ok(!JSON.stringify(outside).includes(ws));
  assert.equal((await raj.get("/api/workspace-slugs/check?slug=Bad_Name")).json.reason, "invalid");
  assert.equal((await raj.get(`/api/workspace-slugs/check?slug=x1&for=${ws}`)).status, 404, "not a member: as if it didn't exist");

  // rename
  assert.equal((await b.patch(`/api/workspaces/${ws}`, { slug: "northwind-hq" })).status, 200);
  assert.equal((await b.get(`/api/workspaces/${ws}`)).json.workspace.slug, "northwind-hq");
  const [alias] = await h.db.select().from(workspaceSlugAliases).where(eq(workspaceSlugAliases.slug, "northwind"));
  assert.equal(alias?.workspaceId, ws);
  assert.ok((await h.db.select().from(auditLog).where(eq(auditLog.action, "workspace_slug_changed"))).length === 1, "audited");
  // old and new names and the uuid all reach the workspace, at its current name
  for (const ref of ["northwind", "northwind-hq", ws, "NORTHWIND"]) assert.deepEqual((await b.get(`/api/workspace-slugs/${ref}`)).json.workspace, { id: ws, slug: "northwind-hq" }, ref);
  // nobody else can take the old name, at creation or by renaming
  assert.equal((await raj.patch(`/api/workspaces/${rw.json.workspace.id}`, { slug: "northwind" })).status, 409);
  assert.equal((await raj.post("/api/workspaces", { name: "Northwind" })).json.workspace.slug, "northwind-2");
  // the workspace may take its old name back; the alias goes, the name it leaves becomes one
  assert.equal((await b.patch(`/api/workspaces/${ws}`, { slug: "northwind" })).status, 200);
  assert.deepEqual((await h.db.select({ s: workspaceSlugAliases.slug }).from(workspaceSlugAliases).where(eq(workspaceSlugAliases.workspaceId, ws))).map((r) => r.s), ["northwind-hq"]);
  assert.equal((await h.db.select().from(workspaces).where(eq(workspaces.id, ws)))[0]?.slug, "northwind");
});

test("short names: a non-member gets the same 404 for a real workspace as for none; members only change it", async () => {
  const h = await harness();
  const { b, workspaceId: ws } = await setUp(h, { workspace: "Northwind" });
  const raj = await person(h, "Raj", "203.0.113.9");
  await raj.post("/api/workspaces", { name: "Elsewhere" });
  const real = await raj.get("/api/workspace-slugs/northwind"), none = await raj.get("/api/workspace-slugs/no-such-team"), byId = await raj.get(`/api/workspace-slugs/${ws}`);
  assert.deepEqual([real.status, none.status, byId.status], [404, 404, 404]);
  assert.equal(real.json.error.message, none.json.error.message);
  assert.equal((await raj.patch(`/api/workspaces/${ws}`, { slug: "stolen" })).status, 404);
  // a member who isn't staff
  const inv = await b.post(`/api/workspaces/${ws}/invitations`, { email: "mia@example.test", role: "member" });
  assert.equal(inv.status, 201);
  const mia = browser(h, "203.0.113.20");
  assert.equal((await mia.post(`/api/invitations/${linkToken(h, "mia@example.test", "invite")}/accept`, { name: "Mia", password: "a long passphrase" })).status, 200);
  assert.equal((await mia.patch(`/api/workspaces/${ws}`, { slug: "mias-now" })).status, 403);
  assert.equal((await mia.get(`/api/workspace-slugs/check?slug=x1&for=${ws}`)).status, 403);
  assert.deepEqual((await mia.get("/api/workspace-slugs/northwind")).json.workspace, { id: ws, slug: "northwind" });
});
