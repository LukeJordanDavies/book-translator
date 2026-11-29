import test from "node:test";
import assert from "node:assert/strict";
import {
  selectTranslationContext,
  MAX_TRANSLATION_CONTEXT_CHARACTERS,
  MAX_RECENT_CONTEXT_CHARACTERS,
} from "../services/translationContextSelectionService.js";

const earlier = [
  "Previous chapter: Chapter One",
  "Original excerpt:",
  "Captain Rowan crossed the stone bridge.",
  "French translation:",
  "Le capitaine Rowan traversa le pont de pierre.",
].join("\n\n");

const later = [
  "Previous chapter: Chapter Two",
  "Original excerpt:",
  "Mira opened the old wooden door.",
  "French translation:",
  "Mira ouvrit la vieille porte en bois.",
].join("\n\n");

const chapterContext = [
  "EXCERPTS FROM EARLIER COMPLETED CHAPTERS",
  "These are reference passages, not complete chapter summaries.",
  earlier,
  later,
].join("\n\n");

const characters = [
  { sourceTerm: "Captain Rowan", translatedTerm: "le capitaine Rowan", category: "character" },
  { sourceTerm: "Mira", translatedTerm: "Mira", category: "character" },
];

test("includes chapter sections in chronological order when space allows", () => {
  const chosen = selectTranslationContext({ passageText: "Morning came.", chapterContext });
  assert.match(chosen.chapterContext, /Chapter One/);
  assert.match(chosen.chapterContext, /Chapter Two/);
  assert.ok(chosen.chapterContext.indexOf("Chapter One") < chosen.chapterContext.indexOf("Chapter Two"));
});

test("selects a relevant older chapter ahead of a newer one under a tight limit", () => {
  const chosen = selectTranslationContext({
    passageText: "Captain Rowan returned.", chapterContext,
    glossaryEntries: characters, maxCharacters: 280,
  });
  assert.match(chosen.chapterContext, /Chapter One/);
  assert.doesNotMatch(chosen.chapterContext, /Chapter Two/);
});

test("prefers the newest chapter in the absence of passage clues", () => {
  const chosen = selectTranslationContext({
    passageText: "It began to rain.", chapterContext,
    maxCharacters: 280,
  });
  assert.match(chosen.chapterContext, /Chapter Two/);
  assert.doesNotMatch(chosen.chapterContext, /Chapter One/);
});

test("never truncates a chapter section in the middle", () => {
  const chosen = selectTranslationContext({
    passageText: "Mira opened the door.", chapterContext,
    glossaryEntries: characters, maxCharacters: 280,
  });
  assert.ok(chosen.chapterContext.endsWith("Mira ouvrit la vieille porte en bois."));
});

test("keeps recent context inside its maximum size", () => {
  const recentContext = "An old memory. ".repeat(200) + "The captain returned at dawn.";
  const chosen = selectTranslationContext({ passageText: "", recentContext });
  assert.ok(chosen.recentContext.length <= MAX_RECENT_CONTEXT_CHARACTERS);
  assert.ok(chosen.recentContext.endsWith("The captain returned at dawn."));
});

test("enforces the combined context limit", () => {
  const chosen = selectTranslationContext({
    passageText: "Captain Rowan and Mira spoke.",
    glossaryEntries: characters, recentContext: "A previous scene. ".repeat(100),
    chapterContext,
  });
  assert.ok(chosen.recentContext.length + chosen.chapterContext.length <= MAX_TRANSLATION_CONTEXT_CHARACTERS);
});

test("does not include any context when previous context mode is disabled", () => {
  const chosen = selectTranslationContext({
    passageText: "Mira walked away.", recentContext: "Old text", chapterContext,
    enabled: false,
  });
  assert.deepEqual(chosen, { recentContext: "", chapterContext: "" });
});

test("returns empty context when there are no references", () => {
  assert.deepEqual(selectTranslationContext({ passageText: "Mira left." }), {
    recentContext: "", chapterContext: "",
  });
});

test("ignores source names embedded inside longer names", () => {
  const chosen = selectTranslationContext({
    passageText: "Rowanette passed by.", chapterContext,
    glossaryEntries: [{ sourceTerm: "Rowan", translatedTerm: "Rowan", category: "character" }],
    maxCharacters: 280,
  });
  assert.match(chosen.chapterContext, /Chapter Two/);
});

test("returns a safe empty context with a one-character budget", () => {
  const chosen = selectTranslationContext({
    passageText: "", recentContext: "Very long context", chapterContext,
    maxCharacters: 1,
  });
  assert.equal(chosen.recentContext, "");
  assert.equal(chosen.chapterContext, "");
});

test("rejects invalid maximum lengths", () => {
  assert.throws(() => selectTranslationContext({ passageText: "", maxCharacters: 0 }), /positive integer/);
  assert.throws(() => selectTranslationContext({ passageText: "", maxCharacters: 1.2 }), /positive integer/);
});
