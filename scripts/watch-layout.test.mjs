import assert from "node:assert/strict";
import test from "node:test";
import {
  applyRoomOpen,
  buildTree,
  layoutVariant,
  parseLayout,
  portraitTree,
  updateRatio,
} from "../src/features/watch/split.ts";

test("restored layouts use the saved split directions even after resizing", () => {
  for (const [tree, count, variant] of [
    [buildTree(2, "alt"), 2, "alt"],
    [buildTree(3, "alt"), 3, "alt"],
    [portraitTree(3), 3, "portrait"],
    [portraitTree(4), 4, "portrait"],
  ]) {
    const rooms = ["B", "A", "C", "D"].slice(0, count);
    const resized = updateRatio(tree, "", 0.38);
    const restored = parseLayout(JSON.stringify({ version: 1, count, tree: resized, rooms }));
    assert.ok(restored);
    assert.deepEqual(restored.rooms, rooms);
    assert.deepEqual(restored.tree, resized);
    assert.equal(layoutVariant(restored.tree), variant);
  }
});

test("default trees after adding or removing a slot use the default selection", () => {
  for (const count of [1, 2, 3, 4]) {
    assert.equal(layoutVariant(buildTree(count)), "default");
  }
});

test("open completions preserve earlier opens, closes and reordered replacement targets", () => {
  let rooms = applyRoomOpen(["A"], "B", undefined, -1);
  rooms = applyRoomOpen(rooms, "C", undefined, -1);
  assert.deepEqual(rooms, ["A", "B", "C"]);
  rooms = rooms.filter((id) => id !== "A");
  assert.deepEqual(applyRoomOpen(rooms, "D", "C", 2), ["B", "D"]);
  assert.deepEqual(applyRoomOpen(rooms, "B", undefined, -1), rooms);
});
