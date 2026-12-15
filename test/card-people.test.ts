// SPDX-License-Identifier: FSL-1.1-MIT
// People on cards (SPEC §11e item 11): the card face's owner, 2 people and
// "+n", 2 agents and "+n", its tooltip, and the People picker's rows and copy. Pure; no database.
import assert from "node:assert/strict";
import test from "node:test";
import { FACE_MAX, faceStack, firstName, mentionSub, peopleCopy, pickerRows } from "../src/web/ui/lib/card-people.ts";

const P = (id: string, name: string) => ({ id, name });
const ana = P("u1", "Ana Ruiz"), marek = P("u2", "Marek Novak"), lena = P("u3", "Lena Ito"), gina = P("u4", "Gina Guest");

test("card face: owner, then up to 2 people and +n, then up to 2 agents and +n", () => {
  assert.equal(FACE_MAX, 2);
  const ag = (id: string, name: string, wk = false) => ({ id, name, wk });
  const f = faceStack(ana, [marek, ana, lena, gina], [ag("a1", "Claude Code"), ag("a2", "Codex"), ag("a3", "Cursor", true)]);
  assert.deepEqual(f.people.map((p) => p.id), ["u2", "u3"]); // the owner is never counted twice
  assert.deepEqual(f.peopleMore.map((p) => p.id), ["u4"]);
  assert.deepEqual(f.agents.map((a) => a.id), ["a3", "a1"]); // working first, so its ring shows
  assert.deepEqual(f.agentsMore.map((a) => a.id), ["a2"]);
  assert.equal(f.title, "Ana Ruiz (owner), Marek Novak, Lena Ito, Gina Guest, Cursor (working), Claude Code, Codex");
  const small = faceStack(null, [marek], []);
  assert.equal(small.title, "Marek Novak");
  assert.deepEqual([small.peopleMore.length, small.agentsMore.length], [0, 0]);
});

test("People picker: everyone but the owner, search by name, checkmarks for people on the card", () => {
  const rows = pickerRows([ana, marek, lena, gina], ana.id, [lena.id], "");
  assert.deepEqual(rows.map((r) => [r.p.id, r.on]), [["u2", false], ["u3", true], ["u4", false]]);
  assert.deepEqual(pickerRows([ana, marek, lena], ana.id, [], "  MAR ").map((r) => r.p.id), ["u2"]);
  assert.deepEqual(pickerRows([ana, marek], null, [], "").map((r) => r.p.id), ["u1", "u2"]);
});

test("People picker copy", () => {
  assert.equal(firstName("  Marek Novak "), "Marek");
  // @ picker sub-line: Guest, else job title, else role
  assert.equal(mentionSub({ guest: true, role: "guest" }), "Guest");
  assert.equal(mentionSub({ role: "member", title: "Designer" }), "Designer");
  assert.equal(mentionSub({ role: "admin", title: null }), "Admin");
  assert.equal(mentionSub({}), "");
  assert.equal(peopleCopy.add(0), "Add people");
  assert.equal(peopleCopy.add(2), "Add");
  assert.equal(peopleCopy.canSee("Payments"), "Can see Payments");
  assert.equal(peopleCopy.added("Marek Novak"), "Marek added. They get this card’s comments and decisions.");
  assert.equal(peopleCopy.removed("Marek Novak", "PAY-142"), "Marek removed from PAY-142");
  assert.equal(peopleCopy.note, "People get this card’s comments and decision notes, like the owner.");
});
