import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as cheerio from "cheerio";

import { getTranslation, saveTranslation } from "../database/translationRepository.js";
import { createManualTranslationEditService } from "../services/manualTranslationEditService.js";
import {
  createManualReviewIntegrationService,
  ManualReviewError,
} from "../services/manualReviewIntegrationService.js";

const settings = {
  targetLanguage: "French",
  style: "literary" as const,
  contextMode: "previous" as const,
};
const key = { blockId: 101, ...settings };

function fixture() {
  const connection = new Database(":memory:");
  connection.exec(`
    CREATE TABLE books (id INTEGER PRIMARY KEY);
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL,
      original_id TEXT NOT NULL, position INTEGER NOT NULL
    );
    CREATE TABLE content_blocks (
      id INTEGER PRIMARY KEY, chapter_id INTEGER NOT NULL,
      type TEXT NOT NULL, text TEXT NOT NULL, position INTEGER NOT NULL
    );
    CREATE TABLE translations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      block_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      translated_html TEXT,
      is_manual_edit INTEGER NOT NULL DEFAULT 0 CHECK(is_manual_edit IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(block_id, target_language, style, context_mode)
    );
    CREATE TABLE translation_quality_reviews (
      issue_id TEXT PRIMARY KEY,
      book_id INTEGER NOT NULL,
      block_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL
    );
    -- The trigger also appears in the Step 4 installation guide.
    CREATE TRIGGER invalidate_quality_review_after_translation_change
    AFTER UPDATE OF translated_text, translated_html ON translations
    WHEN OLD.translated_text IS NOT NEW.translated_text
      OR OLD.translated_html IS NOT NEW.translated_html
    BEGIN
      DELETE FROM translation_quality_reviews
      WHERE block_id = NEW.block_id
        AND target_language = NEW.target_language
        AND style = NEW.style
        AND context_mode = NEW.context_mode;
    END;
    INSERT INTO books(id) VALUES (15), (99);
    INSERT INTO chapters (id, book_id, original_id, position)
    VALUES (5, 15, 'ch-one', 1), (6, 15, 'ch-two', 2);
    INSERT INTO content_blocks (id, chapter_id, type, text, position)
    VALUES
      (101, 5, 'paragraph', 'Mira entered the Vale.', 1),
      (102, 5, 'paragraph', 'She paused.', 2),
      (103, 5, 'heading', 'Two', 3),
      (104, 6, 'paragraph', 'Rowan returned.', 1),
      (105, 6, 'paragraph', 'They left.', 2);
  `);
  const service = createManualReviewIntegrationService(connection);
  const editor = createManualTranslationEditService(connection);
  const seed = () => saveTranslation(key, "Mira entre dans la vallée.", "Mira entre dans la vallée.", connection);
  const manuallyEdit = (text = "Mira entra dans le Val Argenté.") => {
    const preview = editor.getPreview(101, settings);
    return editor.saveEdit(101, settings, preview.version, [{ index: 0, text }]);
  };
  const acknowledge = (issueId: string, blockId = 101, givenSettings = settings) => {
    connection.prepare(`
      INSERT INTO translation_quality_reviews
      (issue_id, book_id, block_id, target_language, style, context_mode)
      VALUES (?, 15, ?, ?, ?, ?)
    `).run(issueId, blockId, givenSettings.targetLanguage, givenSettings.style, givenSettings.contextMode);
  };
  return { connection, service, editor, seed, manuallyEdit, acknowledge };
}

function withFixture(run: (f: ReturnType<typeof fixture>) => void) {
  const f = fixture();
  try { run(f); } finally { f.connection.close(); }
}

test("returns null for a missing chapter", () => withFixture(({ service }) => {
  assert.equal(service.getChapterReview(15, "missing", settings), null);
}));

test("returns null for an unknown book", () => withFixture(({ service }) => {
  assert.equal(service.getBookReview(333, settings), null);
}));

test("newly imported text has no exportable translations", () => withFixture(({ service }) => {
  const review = service.getChapterReview(15, "ch-one", settings)!;
  assert.equal(review.total, 3);
  assert.equal(review.translated, 0);
  assert.equal(review.missing, 3);
  assert.equal(review.translationComplete, false);
}));

test("text without XHTML is marked incomplete for export", () => withFixture(({ connection, service }) => {
  saveTranslation(key, "Bonjour", null, connection);
  const result = service.getChapterReview(15, "ch-one", settings)!;
  assert.equal(result.missingXhtml, 1);
  assert.equal(result.translated, 0);
  assert.equal(result.blocks[0].hasTranslation, true);
  assert.equal(result.blocks[0].exportable, false);
}));

test("manually corrected passages are identified in chapter review", () => withFixture((f) => {
  f.seed(); f.manuallyEdit();
  const result = f.service.getChapterReview(15, "ch-one", settings)!;
  assert.equal(result.manuallyCorrected, 1);
  assert.equal(result.blocks[0].isManualEdit, true);
  assert.equal(result.blocks[0].exportable, true);
}));

test("book review counts passages across chapters", () => withFixture(({ connection, service, seed }) => {
  seed();
  saveTranslation({ blockId: 104, ...settings }, "Rowan revint.", "Rowan revint.", connection);
  const result = service.getBookReview(15, settings)!;
  assert.equal(result.total, 5);
  assert.equal(result.translated, 2);
  assert.equal(result.missing, 3);
  assert.equal(result.translationComplete, false);
}));

test("fully translated book is complete but not assumed quality-approved", () => withFixture(({ connection, service }) => {
  for (const id of [101, 102, 103, 104, 105]) {
    saveTranslation({ blockId: id, ...settings }, `Text ${id}`, `Text ${id}`, connection);
  }
  const result = service.getBookReview(15, settings)!;
  assert.equal(result.translationComplete, true);
  assert.equal(result.missing, 0);
  assert.equal(result.acknowledgedQualityIssues, 0);
}));

test("translation status is scoped to language", () => withFixture(({ connection, service, seed }) => {
  seed();
  assert.equal(service.getChapterReview(15, "ch-one", { ...settings, targetLanguage: "German" })!.translated, 0);
  assert.equal(service.getChapterReview(15, "ch-one", settings)!.translated, 1);
  assert.equal(getTranslation(key, connection)?.translated_text, "Mira entre dans la vallée.");
}));

test("translation status is scoped to style and context", () => withFixture(({ service, seed }) => {
  seed();
  assert.equal(service.getBookReview(15, { ...settings, style: "faithful" })!.translated, 0);
  assert.equal(service.getBookReview(15, { ...settings, contextMode: "none" })!.translated, 0);
}));

test("previously acknowledged quality issues appear in the book summary", () => withFixture((f) => {
  f.acknowledge("qa-1"); f.acknowledge("qa-2", 102);
  const result = f.service.getBookReview(15, settings)!;
  assert.equal(result.acknowledgedQualityIssues, 2);
}));

test("manual changes invalidate old quality acknowledgements atomically", () => withFixture((f) => {
  f.seed(); f.acknowledge("qa-old");
  f.manuallyEdit();
  assert.equal(f.service.getBookReview(15, settings)!.acknowledgedQualityIssues, 0);
  assert.equal(getTranslation(key, f.connection)?.is_manual_edit, 1);
}));

test("updating a passage keeps unrelated quality acknowledgements", () => withFixture((f) => {
  f.seed(); f.acknowledge("qa-passage-101"); f.acknowledge("qa-passage-102", 102);
  f.manuallyEdit();
  assert.equal(f.service.getBookReview(15, settings)!.acknowledgedQualityIssues, 1);
}));

test("invalid release versions are rejected", () => withFixture((f) => {
  f.seed(); f.manuallyEdit();
  assert.throws(() => f.service.releaseProtection(101, settings, "bad"),
    (err: unknown) => err instanceof ManualReviewError && err.statusCode === 400);
}));

test("releasing an AI-only translation is rejected", () => withFixture((f) => {
  f.seed();
  const version = f.editor.getPreview(101, settings).version;
  assert.throws(() => f.service.releaseProtection(101, settings, version),
    (err: unknown) => err instanceof ManualReviewError && err.statusCode === 409);
}));

test("stale version cannot unlock a protected correction", () => withFixture((f) => {
  f.seed();
  const oldVersion = f.editor.getPreview(101, settings).version;
  f.manuallyEdit();
  assert.throws(() => f.service.releaseProtection(101, settings, oldVersion),
    (err: unknown) => err instanceof ManualReviewError && err.statusCode === 409);
  assert.equal(getTranslation(key, f.connection)?.is_manual_edit, 1);
}));

test("release changes only the flag, preserving exact saved text and XHTML", () => withFixture((f) => {
  f.seed(); f.manuallyEdit();
  const before = getTranslation(key, f.connection)!;
  const version = f.editor.getPreview(101, settings).version;
  const response = f.service.releaseProtection(101, settings, version);
  const after = getTranslation(key, f.connection)!;
  assert.equal(response.isManualEdit, false);
  assert.equal(after.is_manual_edit, 0);
  assert.equal(after.translated_text, before.translated_text);
  assert.equal(after.translated_html, before.translated_html);
  assert.equal(cheerio.load(`<root>${after.translated_html}</root>`, { xmlMode: true })("root").text(),
    "Mira entra dans le Val Argenté.");
}));

test("future AI save can replace a deliberately unprotected correction", () => withFixture((f) => {
  f.seed(); f.manuallyEdit();
  const version = f.editor.getPreview(101, settings).version;
  f.service.releaseProtection(101, settings, version);
  saveTranslation(key, "Fresh AI text", "<em>Fresh AI text</em>", f.connection);
  assert.equal(getTranslation(key, f.connection)?.translated_html, "<em>Fresh AI text</em>");
}));

test("saved manual XHTML remains the version selected for EPUB reconstruction", () => withFixture((f) => {
  f.seed(); f.manuallyEdit();
  // Matches the translation key and saved XHTML used by getExportBlocks.
  const row = f.connection.prepare(`
    SELECT t.translated_html AS html, t.is_manual_edit AS manual
    FROM content_blocks cb
    LEFT JOIN translations t ON t.block_id = cb.id
      AND t.target_language = ? AND t.style = ? AND t.context_mode = ?
    WHERE cb.id = 101
  `).get(settings.targetLanguage, settings.style, settings.contextMode) as { html: string; manual: number };
  assert.equal(row.manual, 1);
  const decoded = cheerio.load(`<root>${row.html}</root>`, { xmlMode: true })("root").text();
  assert.equal(decoded, "Mira entra dans le Val Argenté.");
}));
