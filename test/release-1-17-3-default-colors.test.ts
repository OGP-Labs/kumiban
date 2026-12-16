// SPDX-License-Identifier: FSL-1.1-MIT
// 1.17.3: default colours (DECISIONS.md). A board created without a colour takes one no live board in the workspace has,
// a label one no label on its board has; when every colour is taken, one of the least used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD_KEYS, LABEL_KEYS, pickUnusedColor } from "../src/shared/palette.ts";
import { harness, setUp } from "./helpers.ts";

const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]!; };

test("pickUnusedColor never repeats a colour until the palette is used up", () => {
  for (let run = 0; run < 50; run++) {
    const used: string[] = [];
    for (let i = 0; i < BOARD_KEYS.length; i++) used.push(pickUnusedColor(BOARD_KEYS, used));
    assert.equal(new Set(used).size, BOARD_KEYS.length, used.join());
  }
});

test("pickUnusedColor: when every colour is used, one of the least used", () => {
  const used = [...BOARD_KEYS, ...BOARD_KEYS.filter((c) => c !== "teal" && c !== "sky")];
  for (let i = 0; i < 30; i++) assert.ok(["teal", "sky"].includes(pickUnusedColor(BOARD_KEYS, used)));
  // colours outside the palette, old hex values' case and blanks don't count
  assert.equal(pickUnusedColor(["blue", "teal"], ["BLUE", "pink", null, undefined, ""], () => 0.99), "teal");
});

test("pickUnusedColor is deterministic with an injected random", () => {
  assert.equal(pickUnusedColor(LABEL_KEYS, [], () => 0), LABEL_KEYS[0]);
  assert.equal(pickUnusedColor(LABEL_KEYS, [], () => 0.999999), LABEL_KEYS.at(-1));
  assert.equal(pickUnusedColor(LABEL_KEYS, ["blue", "teal"], () => 0), "amber");
  assert.equal(pickUnusedColor(LABEL_KEYS, [], () => 1), LABEL_KEYS.at(-1), "a random of exactly 1 stays in range");
  const r = seq(0.5, 0.1);
  assert.deepEqual([pickUnusedColor(BOARD_KEYS, [], r), pickUnusedColor(BOARD_KEYS, [], r)], [BOARD_KEYS[4], BOARD_KEYS[0]]);
});

test("the server picks an unused colour for a board or a label created without one; archived boards don't count", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const live = async () => ((await owner.get(`/api/workspaces/${ws}/boards`)).json.boards as { id: string; color: string; archivedAt: string | null }[]).filter((b) => !b.archivedAt);
  const start = (await live()).length;
  const made: { id: string; color: string }[] = [];
  while ((await live()).length < BOARD_KEYS.length) {
    const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: `Board ${made.length + 1}` });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    made.push(r.json.board);
  }
  assert.ok(made.length >= BOARD_KEYS.length - start);
  assert.deepEqual((await live()).map((b) => b.color).sort(), [...BOARD_KEYS].sort(), "every colour once before any repeats");
  // archive one: the next board takes its colour, the only one no live board has
  const gone = made[0]!;
  assert.equal((await owner.patch(`/api/boards/${gone.id}`, { archived: true })).status, 200);
  const next = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Next" });
  assert.equal(next.json.board.color, gone.color);
  // a colour sent is kept
  assert.equal((await owner.post(`/api/workspaces/${ws}/boards`, { name: "Teal", color: "teal" })).json.board.color, "teal");

  // labels: the new board's default labels use five colours; a label without one takes one of the other three
  const lb = (await owner.post(`/api/boards/${next.json.board.id}/labels`, { name: "Infra" }));
  assert.equal(lb.status, 201, JSON.stringify(lb.json));
  const labels = (await owner.get(`/api/boards/${next.json.board.id}`)).json.labels as { name: string; color: string }[];
  const others = labels.filter((l) => l.name !== "Infra").map((l) => l.color);
  assert.ok(LABEL_KEYS.includes(lb.json.label.color) && !others.includes(lb.json.label.color), `${lb.json.label.color} vs ${others.join()}`);
});
