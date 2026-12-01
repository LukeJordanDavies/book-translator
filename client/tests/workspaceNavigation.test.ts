import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKSPACE_VIEWS,
  adjacentChapterIndex,
  chapterPositionLabel,
  initialChapterIndex,
  isValidChapterIndex,
  resolveView,
} from "../src/navigation/workspaceNavigation.ts";

test("navigation includes all five views in order", () => {
  assert.deepEqual(WORKSPACE_VIEWS.map((item) => item.id), [
    "library", "translate", "review", "quality", "export",
  ]);
});

test("navigation cannot enter book-specific views without a selected book", () => {
  for (const view of WORKSPACE_VIEWS) {
    assert.equal(resolveView(view.id, false), "library");
  }
});

test("navigation retains the requested view after a book is selected", () => {
  for (const view of WORKSPACE_VIEWS) {
    assert.equal(resolveView(view.id, true), view.id);
  }
});

test("opening a book with chapters selects its first chapter", () => {
  assert.equal(initialChapterIndex(12), 0);
});

test("a book with no chapters has no selected chapter", () => {
  assert.equal(initialChapterIndex(0), null);
});

test("invalid chapter counts cannot create a selection", () => {
  assert.equal(initialChapterIndex(-1), null);
  assert.equal(initialChapterIndex(NaN), null);
  assert.equal(initialChapterIndex(1.5), null);
});

test("valid chapters are zero-based and within bounds", () => {
  assert.equal(isValidChapterIndex(0, 4), true);
  assert.equal(isValidChapterIndex(3, 4), true);
});

test("chapter selection rejects out-of-range and noninteger indexes", () => {
  assert.equal(isValidChapterIndex(-1, 4), false);
  assert.equal(isValidChapterIndex(4, 4), false);
  assert.equal(isValidChapterIndex(1.5, 4), false);
  assert.equal(isValidChapterIndex(null, 4), false);
});

test("next chapter advances by one without skipping", () => {
  assert.equal(adjacentChapterIndex(1, 5, 1), 2);
});

test("previous chapter goes back one", () => {
  assert.equal(adjacentChapterIndex(2, 5, -1), 1);
});

test("previous is unavailable for first chapter", () => {
  assert.equal(adjacentChapterIndex(0, 5, -1), null);
});

test("next is unavailable for final chapter", () => {
  assert.equal(adjacentChapterIndex(4, 5, 1), null);
});

test("invalid chapter selection cannot move", () => {
  assert.equal(adjacentChapterIndex(null, 5, 1), null);
  assert.equal(adjacentChapterIndex(-1, 5, 1), null);
});

test("chapter position uses human-friendly numbering", () => {
  assert.equal(chapterPositionLabel(2, 8), "Section 3 of 8");
});

test("empty chapter position is labelled clearly", () => {
  assert.equal(chapterPositionLabel(null, 0), "No section selected");
});
