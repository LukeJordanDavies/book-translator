import test from "node:test";
import assert from "node:assert/strict";

import Database from "better-sqlite3";

import {
  createChapterContinuityService,
  MAX_CONTEXT_CHARACTERS,
} from "../services/chapterContinuityService.js";

const settings = {
  targetLanguage: "French",
  style: "literary" as const,
  contextMode: "previous" as const,
};

function createTestDatabase() {
  const connection = new Database(":memory:");

  connection.exec(`
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL,
      original_id TEXT NOT NULL,
      title TEXT NOT NULL,
      position INTEGER NOT NULL
    );

    CREATE TABLE content_blocks (
      id INTEGER PRIMARY KEY,
      chapter_id INTEGER NOT NULL,
      position INTEGER NOT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL
    );

    CREATE TABLE translations (
      id INTEGER PRIMARY KEY,
      block_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL,
      translated_text TEXT NOT NULL
    );

    INSERT INTO chapters
      (id, book_id, original_id, title, position)
    VALUES
      (1, 15, 'first', 'Chapter One', 1),
      (2, 15, 'second', 'Chapter Two', 2),
      (3, 15, 'third', 'Chapter Three', 3),
      (4, 15, 'current', 'Chapter Four', 4);

    INSERT INTO content_blocks
      (id, chapter_id, position, type, text)
    VALUES
      (
        11, 1, 1, 'paragraph',
        'Mira entered the Silver Vale.'
      ),
      (
        21, 2, 1, 'paragraph',
        'Rowan promised to return after sunrise.'
      ),
      (
        31, 3, 1, 'paragraph',
        'This chapter is not translated yet.'
      ),
      (
        41, 4, 1, 'paragraph',
        'The story continues.'
      );

    INSERT INTO translations
      (
        id, block_id, target_language,
        style, context_mode, translated_text
      )
    VALUES
      (
        1, 11, 'French',
        'literary', 'previous',
        'Mira entra dans le Val Argenté.'
      ),
      (
        2, 21, 'French',
        'literary', 'previous',
        'Rowan promit de revenir après le lever du soleil.'
      );
  `);

  return connection;
}

test(
  "includes earlier completed chapters in order",
  () => {
    const connection = createTestDatabase();

    try {
      const service =
        createChapterContinuityService(
          connection
        );

      const context = service.getContext(
        15,
        "current",
        settings
      );

      assert.match(
        context,
        /Chapter One/
      );

      assert.match(
        context,
        /Chapter Two/
      );

      assert.ok(
        context.indexOf("Chapter One") <
        context.indexOf("Chapter Two")
      );

      assert.match(
        context,
        /le Val Argenté/i
      );
    } finally {
      connection.close();
    }
  }
);

test(
  "skips earlier chapters with missing translations",
  () => {
    const connection = createTestDatabase();

    try {
      const service =
        createChapterContinuityService(
          connection
        );

      const context = service.getContext(
        15,
        "current",
        settings
      );

      assert.doesNotMatch(
        context,
        /Chapter Three/
      );

      assert.doesNotMatch(
        context,
        /This chapter is not translated yet/
      );
    } finally {
      connection.close();
    }
  }
);

test(
  "returns empty context for first or unknown chapters",
  () => {
    const connection = createTestDatabase();

    try {
      const service =
        createChapterContinuityService(
          connection
        );

      assert.equal(
        service.getContext(
          15,
          "first",
          settings
        ),
        ""
      );

      assert.equal(
        service.getContext(
          15,
          "missing",
          settings
        ),
        ""
      );
    } finally {
      connection.close();
    }
  }
);

test(
  "disables chapter context when context mode is none",
  () => {
    const connection = createTestDatabase();

    try {
      const service =
        createChapterContinuityService(
          connection
        );

      assert.equal(
        service.getContext(
          15,
          "current",
          {
            ...settings,
            contextMode: "none",
          }
        ),
        ""
      );
    } finally {
      connection.close();
    }
  }
);

test(
  "keeps language and style settings separate",
  () => {
    const connection = createTestDatabase();

    try {
      const service =
        createChapterContinuityService(
          connection
        );

      assert.equal(
        service.getContext(
          15,
          "current",
          {
            ...settings,
            targetLanguage: "German",
          }
        ),
        ""
      );

      assert.equal(
        service.getContext(
          15,
          "current",
          {
            ...settings,
            style: "faithful",
          }
        ),
        ""
      );
    } finally {
      connection.close();
    }
  }
);

test(
  "ignores a chapter that becomes incomplete",
  () => {
    const connection = createTestDatabase();

    try {
      // Add a heading without a saved
      // translation to Chapter Two.
      connection.prepare(`
        INSERT INTO content_blocks
          (id, chapter_id, position, type, text)
        VALUES
          (22, 2, 2, 'heading', 'A New Beginning')
      `).run();

      const service =
        createChapterContinuityService(
          connection
        );

      const context = service.getContext(
        15,
        "current",
        settings
      );

      assert.match(
        context,
        /Chapter One/
      );

      assert.doesNotMatch(
        context,
        /Chapter Two/
      );
    } finally {
      connection.close();
    }
  }
);

test(
  "limits the amount of chapter context",
  () => {
    const connection = createTestDatabase();

    try {
      const longText = "A".repeat(10000);
      const longTranslation = "B".repeat(
        10000
      );

      connection.prepare(`
        UPDATE content_blocks
        SET text = ?
        WHERE id IN (11, 21)
      `).run(longText);

      connection.prepare(`
        UPDATE translations
        SET translated_text = ?
        WHERE block_id IN (11, 21)
      `).run(longTranslation);

      const service =
        createChapterContinuityService(
          connection
        );

      const context = service.getContext(
        15,
        "current",
        settings
      );

      assert.ok(
        context.length <=
        MAX_CONTEXT_CHARACTERS
      );

      assert.ok(context.length > 0);
    } finally {
      connection.close();
    }
  }
);
