/// <reference types="node" />
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  describeChapterSelection,
  shouldFocusWorkspaceHeading,
  workspaceHeadingId,
} from "../src/accessibility/workspaceAccessibility.ts";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/AccessibilityPolish.css", import.meta.url), "utf8");
const views = ["library", "translate", "review", "quality", "export"] as const;

test("all five workspace headings have different nonempty IDs", () => {
  const ids = views.map(workspaceHeadingId);
  assert.equal(new Set(ids).size, 5);
  assert.ok(ids.every((id) => id.startsWith("workspace-") && id.endsWith("-title")));
});

test("library has a stable heading target", () => {
  assert.equal(workspaceHeadingId("library"), "workspace-library-title");
});

test("review has a stable heading target", () => {
  assert.equal(workspaceHeadingId("review"), "workspace-review-title");
});

test("the first render never steals keyboard focus", () => {
  assert.equal(shouldFocusWorkspaceHeading(null, "library"), false);
});

test("polling without navigation never moves focus", () => {
  assert.equal(shouldFocusWorkspaceHeading("translate", "translate"), false);
});

test("switching to a different view requests a heading focus", () => {
  assert.equal(shouldFocusWorkspaceHeading("translate", "review"), true);
  assert.equal(shouldFocusWorkspaceHeading("review", "library"), true);
});

test("chapter selection includes its 1-based position and title", () => {
  assert.equal(describeChapterSelection("The Crossing", 2, 6), "Selected section 3 of 6: The Crossing.");
});

test("chapter selection trims whitespace", () => {
  assert.equal(describeChapterSelection("  Chapter One  ", 0, 1), "Selected section 1 of 1: Chapter One.");
});

test("missing chapter title has safe narration", () => {
  assert.equal(describeChapterSelection(null, 0, 1), "No chapter selected.");
  assert.equal(describeChapterSelection("", 0, 1), "No chapter selected.");
});

test("invalid or fractional chapter indexes never announce a fabricated chapter", () => {
  for (const index of [-1, 4, 0.5, null]) {
    assert.equal(describeChapterSelection("Example", index, 4), "No chapter selected.");
  }
});

test("invalid chapter totals never announce a fabricated count", () => {
  for (const count of [0, -1, 1.5, Number.NaN]) {
    assert.equal(describeChapterSelection("Example", 0, count), "No chapter selected.");
  }
});

test("App includes a functional skip-to-content link and destination", () => {
  assert.match(app, /href="#workspace-content"/);
  assert.match(app, /id="workspace-content"[^>]*tabIndex=\{-1\}/);
});

test("all workspace views connect their section labels to focusable headings", () => {
  for (const view of views) {
    assert.ok(app.includes(`aria-labelledby={workspaceHeadingId("${view}")}`));
    assert.ok(app.includes(`id={workspaceHeadingId("${view}")} tabIndex={-1}`));
  }
});

test("workspace changes focus the matching heading", () => {
  assert.match(app, /shouldFocusWorkspaceHeading\(previousViewRef\.current, view\)/);
  assert.match(app, /heading\?\.focus\(\)/);
});

test("chapter changes have a polite screen reader announcement", () => {
  assert.match(app, /role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(app, /describeChapterSelection\(activeChapter\?\.title/);
});

test("navigation uses ordinary labelled buttons rather than an incomplete ARIA tab widget", () => {
  assert.match(app, /<nav className="app-navigation" aria-label="Main navigation">/);
  assert.match(app, /aria-current=\{view === item\.id \? "page" : undefined\}/);
  assert.doesNotMatch(app, /role="tablist"/);
});

test("keyboard focus has an explicit visible outline", () => {
  assert.match(css, /:focus-visible/);
  assert.match(css, /outline: 3px solid/);
});

test("small screens have wrapped navigation rather than required horizontal scrolling", () => {
  assert.match(css, /max-width: 560px/);
  assert.match(css, /\.app-navigation\s*\{\s*flex-wrap: wrap;/);
});

test("review comparison stacks into one column on narrower screens", () => {
  assert.match(css, /max-width: 900px/);
  assert.match(css, /\.review-reader__comparison\s*\{\s*grid-template-columns: minmax\(0, 1fr\)/);
});

test("user motion preference and forced colours are honoured", () => {
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /forced-colors: active/);
});

test("mobile buttons have comfortable tap targets", () => {
  assert.match(css, /min-height: 44px/);
});
