import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import {
  isCompleteSavedTranslation,
  selectPendingChapterBlocks,
} from "../services/translationRecoveryService.js";
import {
  getFormattedChapterTranslations,
} from "../database/translationRepository.js";
import {
  getBookTranslationProgress,
} from "../services/bookTranslationService.js";

const settings = {
  targetLanguage: "French",
  style: "literary" as const,
  contextMode: "previous" as const,
};

const blocks = [
  { id: 101, text: "First" },
  { id: 102, text: "Second" },
  { id: 103, text: "Third" },
  { id: 104, text: "Fourth" },
  { id: 105, text: "Fifth" },
];

test("recognises saved text and XHTML as complete", () => {
  assert.equal(isCompleteSavedTranslation({
    translated_text: "Bonjour",
    translated_html: "<p>Bonjour</p>",
  }), true);
});

test("rejects missing saved translation", () => {
  assert.equal(isCompleteSavedTranslation(null), false);
  assert.equal(isCompleteSavedTranslation(undefined), false);
});

test("rejects null or empty translated XHTML", () => {
  assert.equal(isCompleteSavedTranslation({
    translated_text: "Bonjour",
    translated_html: null,
  }), false);
  assert.equal(isCompleteSavedTranslation({
    translated_text: "Bonjour",
    translated_html: "",
  }), false);
});

test("rejects whitespace-only translated XHTML", () => {
  assert.equal(isCompleteSavedTranslation({
    translated_text: "Bonjour",
    translated_html: " \n\t ",
  }), false);
});

test("rejects empty or whitespace-only translated text", () => {
  assert.equal(isCompleteSavedTranslation({
    translated_text: "",
    translated_html: "<p />",
  }), false);
  assert.equal(isCompleteSavedTranslation({
    translated_text: " \n ",
    translated_html: "<p />",
  }), false);
});

test("skips already-completed blocks after a restart", () => {
  const saved = new Map([[101, "Un"], [102, "Deux"]]);
  const pending = selectPendingChapterBlocks(blocks, saved, 3);
  assert.deepEqual(pending.map((block) => block.id), [103, 104, 105]);
});

test("preserves order when completed blocks are interleaved", () => {
  const saved = new Map([[102, "Deux"], [104, "Quatre"]]);
  const pending = selectPendingChapterBlocks(blocks, saved, 3);
  assert.deepEqual(pending.map((block) => block.id), [101, 103, 105]);
});

test("limits work to the requested chapter batch size", () => {
  const pending = selectPendingChapterBlocks(blocks, new Map(), 2);
  assert.deepEqual(pending.map((block) => block.id), [101, 102]);
});

test("does not treat whitespace-only cached text as saved", () => {
  const saved = new Map([[101, " \n "], [102, "Deux"]]);
  const pending = selectPendingChapterBlocks(blocks, saved, 2);
  assert.deepEqual(pending.map((block) => block.id), [101, 103]);
});

test("returns an empty batch once every block is saved", () => {
  const saved = new Map(blocks.map((block) => [block.id, "done"]));
  assert.deepEqual(selectPendingChapterBlocks(blocks, saved, 3), []);
});

test("rejects invalid batch sizes", () => {
  for (const size of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => selectPendingChapterBlocks(blocks, new Map(), size),
      /positive integer/
    );
  }
});

test("resumes from the next unfinished block after another interruption", () => {
  const saved = new Map<number, string>([[101, "Un"], [102, "Deux"]]);
  const firstResume = selectPendingChapterBlocks(blocks, saved, 2);
  assert.deepEqual(firstResume.map((block) => block.id), [103, 104]);
  // Simulate each successful database commit in the first resumed batch.
  saved.set(103, "Trois");
  saved.set(104, "Quatre");
  const secondResume = selectPendingChapterBlocks(blocks, saved, 2);
  assert.deepEqual(secondResume.map((block) => block.id), [105]);
});

function createRecoveryFixture() {
  const connection = new Database(":memory:");
  connection.exec(`
    CREATE TABLE books (id INTEGER PRIMARY KEY);
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL,
      position INTEGER NOT NULL
    );
    CREATE TABLE content_blocks (
      id INTEGER PRIMARY KEY,
      chapter_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE TABLE translations (
      id INTEGER PRIMARY KEY,
      block_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      translated_html TEXT,
      UNIQUE (block_id, target_language, style, context_mode)
    );
    INSERT INTO books(id) VALUES (9);
    INSERT INTO chapters(id,book_id,position) VALUES (20,9,0);
    INSERT INTO content_blocks(id,chapter_id,type,text) VALUES
      (101,20,'paragraph','First'),
      (102,20,'paragraph','Second'),
      (103,20,'paragraph','Third'),
      (104,20,'paragraph','Fourth'),
      (105,20,'paragraph','Fifth');
    INSERT INTO translations
      (block_id,target_language,style,context_mode,translated_text,translated_html)
    VALUES
      (101,'French','literary','previous','Un','<p>Un</p>'),
      (102,'French','literary','previous','Deux','<p>Deux</p>'),
      (103,'French','literary','previous','Trois',''),
      (104,'French','literary','previous','   ','<p>Blank text</p>');
  `);
  return connection;
}

test("database cache and progress agree after an interrupted batch", () => {
  const connection = createRecoveryFixture();
  try {
    const saved = getFormattedChapterTranslations(
      blocks.map((block) => block.id),
      { blockId: 0, ...settings },
      connection
    );
    assert.deepEqual([...saved.keys()], [101, 102]);

    const progress = getBookTranslationProgress(9, settings, connection);
    assert.ok(progress);
    assert.equal(progress.translatedBlocks, 2);
    assert.equal(progress.remainingBlocks, 3);
    assert.equal(progress.nextChapterId, 20);
    assert.equal(progress.finished, false);

    const pending = selectPendingChapterBlocks(blocks, saved, 3);
    assert.deepEqual(pending.map((block) => block.id), [103, 104, 105]);
  } finally {
    connection.close();
  }
});

test("database reports completion after all missing blocks are saved", () => {
  const connection = createRecoveryFixture();
  try {
    connection.exec(`
      UPDATE translations SET translated_html = '<p>Trois</p>'
      WHERE block_id = 103;
      UPDATE translations SET translated_text = 'Quatre'
      WHERE block_id = 104;
      INSERT INTO translations
        (block_id,target_language,style,context_mode,translated_text,translated_html)
      VALUES (105,'French','literary','previous','Cinq','<p>Cinq</p>');
    `);

    const saved = getFormattedChapterTranslations(
      blocks.map((block) => block.id),
      { blockId: 0, ...settings },
      connection
    );
    assert.equal(saved.size, 5);
    assert.deepEqual(selectPendingChapterBlocks(blocks, saved, 3), []);

    const progress = getBookTranslationProgress(9, settings, connection);
    assert.ok(progress);
    assert.equal(progress.translatedBlocks, 5);
    assert.equal(progress.remainingBlocks, 0);
    assert.equal(progress.finished, true);
    assert.equal(progress.nextChapterId, null);
  } finally {
    connection.close();
  }
});
