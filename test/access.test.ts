// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §3: canSee, agentSees and every row of the roles table in §3.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROLES, can, canSee, agentSees, isStaff } from "../src/shared/access.ts";
import type { Capability, CapContext } from "../src/shared/access.ts";
import * as server from "../src/server/access.ts";
const row = (cap: Capability, expect: [boolean, boolean, boolean, boolean], ctx: CapContext = {}) =>
  assert.deepEqual(ROLES.map((r) => can(r, cap, ctx)), expect, `${cap} ${JSON.stringify(ctx)}`);

test("§3.2 canSee: workspace boards for everyone but guests; private boards and guests by membership", () => {
  const pub = { visibility: "workspace" as const, memberIds: ["g1"] }, priv = { visibility: "private" as const, memberIds: ["m1", "g1"] };
  for (const role of ["owner", "admin", "member"] as const) {
    assert.equal(canSee(pub, { userId: "x", role }), true, `${role} sees workspace boards`);
    assert.equal(canSee(priv, { userId: "x", role }), false, `${role} doesn't see a private board they're not on`);
  }
  assert.equal(canSee(priv, { userId: "m1", role: "member" }), true);
  assert.equal(canSee(priv, { userId: "x", role: "owner" }), false, "not even the owner");
  assert.equal(canSee(pub, { userId: "g2", role: "guest" }), false, "guests: only boards they're added to");
  assert.equal(canSee(pub, { userId: "g1", role: "guest" }), true);
  assert.equal(canSee(priv, { userId: "g1", role: "guest" }), true);
});

test("§3.3 agentSees: never more than its owner; a board scope narrows it", () => {
  const b = { visibility: "private" as const, memberIds: ["o"] };
  assert.equal(agentSees(b, { userId: "o", role: "member" }, null, "b1"), true);
  assert.equal(agentSees(b, { userId: "o", role: "member" }, ["b2"], "b1"), false);
  assert.equal(agentSees(b, { userId: "o", role: "member" }, [], "b1"), true, "an empty scope means all the owner's boards");
  assert.equal(agentSees(b, { userId: "x", role: "admin" }, null, "b1"), false, "owner lost access → agent did too");
});

test("§3.1 roles table, row by row", () => {
  row("createBoard", [true, true, true, false]);
  row("editBoard", [true, true, true, false]);
  row("deleteBoard", [true, true, false, false]);
  row("deleteBoard", [true, true, true, false], { isBoardCreator: true });
  row("shareBoard", [true, true, true, false]);
  row("editCards", [true, true, true, true]);
  row("answerDecisions", [true, true, true, true]);
  row("deleteComment", [true, true, false, false]);
  row("deleteComment", [true, true, true, true], { isAuthor: true });
  row("connectAgents", [true, true, true, false]);
  row("manageAgent", [true, true, false, false]);
  row("manageAgent", [true, true, true, false], { isOwnAgent: true });
  // v1.3.0: editMemory: workspace entries owner/admin; board entries also the proposing agent's owner (a member)
  row("editMemory", [true, true, false, false]);
  row("editMemory", [true, true, false, false], { memoryScope: "workspace" });
  row("editMemory", [true, true, false, false], { memoryScope: "workspace", isOwnAgent: true });
  row("editMemory", [true, true, false, false], { memoryScope: "board" });
  row("editMemory", [true, true, true, false], { memoryScope: "board", isOwnAgent: true });
  row("inviteMembers", [true, true, false, false], { newRole: "member" });
  row("inviteMembers", [true, true, false, false], { newRole: "guest" });
  row("inviteMembers", [true, false, false, false], { newRole: "admin" });
  row("inviteMembers", [false, false, false, false], { newRole: "owner" });
  row("removeMember", [true, true, false, false], { targetRole: "member" });
  row("removeMember", [true, false, false, false], { targetRole: "admin" });
  row("removeMember", [false, false, false, false], { targetRole: "owner" });
  row("changeRole", [true, true, false, false], { targetRole: "member", newRole: "guest" });
  row("changeRole", [true, false, false, false], { targetRole: "member", newRole: "admin" });
  row("changeRole", [true, false, false, false], { targetRole: "admin", newRole: "member" });
  row("changeRole", [false, false, false, false], { targetRole: "owner", newRole: "admin" });
  row("makeAdmin", [true, false, false, false]);
  row("transferOwnership", [true, false, false, false]);
  row("deleteWorkspace", [true, false, false, false]);
});

test("the server and the web app use one copy of the role rules", () => {
  assert.equal(server.can, can);
  assert.deepEqual(ROLES.map(isStaff), [true, true, false, false]);
});
