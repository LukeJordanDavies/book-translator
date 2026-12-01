import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as cheerio from "cheerio";

import {
  getTranslation,
  saveTranslation,
  getFormattedChapterTranslations,
} from "../database/translationRepository.js";
import {
  createManualTranslationEditService,
  ManualTranslationEditError,
} from "../services/manualTranslationEditService.js";
import {
  createGlossaryRetranslationService,
  GlossaryRetranslationError,
} from "../services/glossaryRetranslationService.js";

function getXhtmlText(
  html: string | null | undefined
): string {
  assert.ok(
    html,
    "Expected saved translated XHTML"
  );

  const $ = cheerio.load(
    `<test-root>${html}</test-root>`,
    { xmlMode: true }
  );

  return $("test-root").text();
}

const settings = {
  targetLanguage: "French",
  style: "literary" as const,
  contextMode: "previous" as const,
};
const key = { blockId: 101, ...settings };

function fixture() {
  const connection = new Database(":memory:");
  connection.exec(`
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      position INTEGER NOT NULL
    );
    CREATE TABLE content_blocks (
      id INTEGER PRIMARY KEY,
      chapter_id INTEGER NOT NULL,
      position INTEGER NOT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL,
      html TEXT NOT NULL
    );
    CREATE TABLE translations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      block_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      translated_html TEXT,
      is_manual_edit INTEGER NOT NULL DEFAULT 0 CHECK (is_manual_edit IN (0,1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (block_id, target_language, style, context_mode)
    );
    CREATE TABLE translation_glossary (
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      source_term TEXT NOT NULL,
      translated_term TEXT NOT NULL,
      category TEXT NOT NULL,
      notes TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO chapters (id, book_id, title, position)
    VALUES (5, 15, 'Chapter One', 1);
    INSERT INTO content_blocks (id, chapter_id, position, type, text, html)
    VALUES
      (101, 5, 1, 'paragraph', 'Mira entered The Silver Vale.', 'Mira entered The Silver Vale.'),
      (102, 5, 2, 'paragraph', 'Mira reached the castle.', 'Mira reached the castle.');
    INSERT INTO translation_glossary
      (id, book_id, target_language, source_term, translated_term,
       category, notes, created_at, updated_at)
    VALUES
      (7, 15, 'French', 'The Silver Vale', 'Le Val Argenté',
       'place', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  `);

  const editor = createManualTranslationEditService(connection);
  function seed() {
    saveTranslation(
      key,
      "Mira entra dans la Vallée Argentée.",
      "Mira entra dans la Vallée Argentée.",
      connection
    );
  }
  function edit(text = "Mira entra dans le Val Argenté.") {
    const preview = editor.getPreview(101, settings);
    return editor.saveEdit(101, settings, preview.version, [
      { index: 0, text },
    ]);
  }
  return { connection, editor, seed, edit };
}

test("new AI translations start unprotected", () => {
  const { connection, seed } = fixture();
  try {
    seed();
    assert.equal(getTranslation(key, connection)?.is_manual_edit, 0);
  } finally { connection.close(); }
});

test("AI can update a translation that was never edited", () => {
  const { connection, seed } = fixture();
  try {
    seed();
    saveTranslation(key, "Version 2", "Version 2", connection);
    assert.equal(getTranslation(key, connection)?.translated_text, "Version 2");
    assert.equal(getTranslation(key, connection)?.is_manual_edit, 0);
  } finally { connection.close(); }
});

test("manual editing marks a translation as protected", () => {
  const { connection, seed, edit } = fixture();
  try {
    seed();
    edit();
    const stored = getTranslation(key, connection);
    assert.equal(stored?.is_manual_edit, 1);
    assert.equal(stored?.translated_text, "Mira entra dans le Val Argenté.");
    assert.equal(getXhtmlText(stored?.translated_html), "Mira entra dans le Val Argenté.");
  } finally { connection.close(); }
});

test("AI saves cannot replace protected text or XHTML", () => {
  const { connection, seed, edit } = fixture();

  try {
    seed();
    edit();

    // Remember the protected XHTML
    // before attempting an AI overwrite.
    const before = getTranslation(
      key,
      connection
    );

    const saved = saveTranslation(
      key,
      "WRONG AI TEXT",
      "<em>WRONG AI XHTML</em>",
      connection
    );

    assert.equal(saved.is_manual_edit, 1);

    assert.equal(
      saved.translated_text,
      "Mira entra dans le Val Argenté."
    );

    // Ensure the original protected XHTML
    // was not overwritten.
    assert.equal(
      saved.translated_html,
      before?.translated_html
    );

    // Check the readable XHTML text.
    assert.equal(
      getXhtmlText(saved.translated_html),
      "Mira entra dans le Val Argenté."
    );
  } finally {
    connection.close();
  }
});

test("a protected translation may be manually corrected again", () => {
  const { connection, seed, edit } = fixture();
  try {
    seed();
    edit();
    edit("Mira pénétra dans le Val Argenté.");
    assert.equal(getTranslation(key, connection)?.translated_text, "Mira pénétra dans le Val Argenté.");
    assert.equal(getTranslation(key, connection)?.is_manual_edit, 1);
  } finally { connection.close(); }
});

test("a stale manual edit is rejected and protection remains", () => {
  const { connection, seed, edit, editor } = fixture();
  try {
    seed();
    const stale = editor.getPreview(101, settings);
    edit();
    assert.throws(
      () => editor.saveEdit(101, settings, stale.version, [{ index: 0, text: "Stale" }]),
      (error: unknown) => error instanceof ManualTranslationEditError && error.statusCode === 409
    );
    assert.equal(getTranslation(key, connection)?.is_manual_edit, 1);
  } finally { connection.close(); }
});

test("protection is scoped to translation style", () => {
  const { connection, seed, edit } = fixture();
  try {
    seed();
    edit();
    const other = { ...key, style: "faithful" as const };
    saveTranslation(other, "Faithful 1", "Faithful 1", connection);
    saveTranslation(other, "Faithful 2", "Faithful 2", connection);
    assert.equal(getTranslation(other, connection)?.translated_text, "Faithful 2");
    assert.equal(getTranslation(other, connection)?.is_manual_edit, 0);
    assert.equal(getTranslation(key, connection)?.is_manual_edit, 1);
  } finally { connection.close(); }
});

test("protection is scoped to language and context mode", () => {
  const { connection, seed, edit } = fixture();
  try {
    seed();
    edit();
    const german = { ...key, targetLanguage: "German" };
    const none = { ...key, contextMode: "none" as const };
    saveTranslation(german, "Deutsch", "Deutsch", connection);
    saveTranslation(none, "Sans contexte", "Sans contexte", connection);
    assert.equal(getTranslation(german, connection)?.is_manual_edit, 0);
    assert.equal(getTranslation(none, connection)?.is_manual_edit, 0);
  } finally { connection.close(); }
});

test("the chapter cache still recognizes protected translations as complete", () => {
  const { connection, seed, edit } = fixture();
  try {
    seed();
    edit();
    const saved = getFormattedChapterTranslations([101, 102], key, connection);
    assert.deepEqual([...saved.keys()], [101]);
    assert.equal(saved.get(101), "Mira entra dans le Val Argenté.");
  } finally { connection.close(); }
});

test("glossary retranslation does not offer protected candidates", () => {
  const { connection, seed, edit } = fixture();
  try {
    seed();
    edit();
    const service = createGlossaryRetranslationService(connection);
    assert.equal(service.getCandidates(15, 7, settings).totalCandidates, 0);
  } finally { connection.close(); }
});

test("glossary retranslation rejects protected blocks without calling AI", async () => {
  const { connection, seed, edit } = fixture();
  let calls = 0;
  try {
    seed();
    edit();
    const service = createGlossaryRetranslationService(connection, async () => {
      calls++;
      return { translatedText: "AI value", translatedHtml: "AI value" };
    });
    await assert.rejects(
      service.retranslateSelected(15, 7, settings, [101]),
      (error: unknown) => error instanceof GlossaryRetranslationError && error.statusCode === 400
    );
    assert.equal(calls, 0);
    assert.equal(getTranslation(key, connection)?.is_manual_edit, 1);
  } finally { connection.close(); }
});

test("glossary retranslation still works for unprotected blocks", async () => {
  const { connection, seed } = fixture();
  let calls = 0;
  try {
    seed();
    const service = createGlossaryRetranslationService(connection, async () => {
      calls++;
      return {
        translatedText: "Mira entra dans le Val Argenté.",
        translatedHtml: "Mira entra dans le Val Argenté.",
      };
    });
    const result = await service.retranslateSelected(15, 7, settings, [101]);
    assert.deepEqual(result.updatedIds, [101]);
    assert.equal(calls, 1);
    assert.equal(getTranslation(key, connection)?.translated_text, "Mira entra dans le Val Argenté.");
    assert.equal(getTranslation(key, connection)?.is_manual_edit, 0);
  } finally { connection.close(); }
});
