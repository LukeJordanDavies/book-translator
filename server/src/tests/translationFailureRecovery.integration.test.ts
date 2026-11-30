import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import type {
  TranslationOptions,
} from "../services/translationService.js";
import {
  retryTransientApiRequest,
} from "../services/apiRequestRetryService.js";
import {
  getFormattedChapterTranslations,
} from "../database/translationRepository.js";
import {
  selectPendingChapterBlocks,
} from "../services/translationRecoveryService.js";
import {
  createJobRepository,
} from "../database/translationJobRepository.js";
import {
  runExclusiveTranslation,
  TranslationOperationConflictError,
} from "../services/translationOperationGuard.js";
import {
  isTranslationLocked,
} from "../services/translationProcessingLock.js";

// These are simulated integration tests: no HTTP server, OpenAI requests,
// production SQLite records, or real retry delays are involved.
const settings: TranslationOptions = {
  targetLanguage: "French",
  style: "literary",
  contextMode: "previous",
};

type Connection = InstanceType<typeof Database>;
type Block = { id: number; text: string };

const blocks: readonly Block[] = [
  { id: 101, text: "First paragraph." },
  { id: 102, text: "Second paragraph." },
  { id: 103, text: "Third paragraph." },
  { id: 104, text: "Fourth paragraph." },
  { id: 105, text: "Fifth paragraph." },
];

let nextBookId = 9000;

function fixture() {
  const connection = new Database(":memory:");
  connection.pragma("foreign_keys = ON");
  connection.exec(`
    CREATE TABLE books (
      id INTEGER PRIMARY KEY
    );
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL,
      position INTEGER NOT NULL,
      FOREIGN KEY (book_id) REFERENCES books(id)
    );
    CREATE TABLE content_blocks (
      id INTEGER PRIMARY KEY,
      chapter_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL,
      FOREIGN KEY (chapter_id) REFERENCES chapters(id)
    );
    CREATE TABLE translations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      block_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      translated_html TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (block_id) REFERENCES content_blocks(id),
      UNIQUE (block_id, target_language, style, context_mode)
    );
    CREATE TABLE book_translation_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (book_id) REFERENCES books(id),
      UNIQUE (book_id, target_language, style, context_mode)
    );
  `);

  const bookId = ++nextBookId;
  connection.prepare("INSERT INTO books (id) VALUES (?)").run(bookId);
  connection.prepare(
    "INSERT INTO chapters (id, book_id, position) VALUES (20, ?, 1)"
  ).run(bookId);

  const insert = connection.prepare(`
    INSERT INTO content_blocks (id, chapter_id, type, text)
    VALUES (?, 20, 'paragraph', ?)
  `);
  for (const block of blocks) insert.run(block.id, block.text);

  return {
    connection,
    bookId,
    jobs: createJobRepository(connection),
  };
}

type Fixture = ReturnType<typeof fixture>;

function save(
  connection: Connection,
  blockId: number,
  translatedText: string,
  translationSettings: TranslationOptions = settings,
  translatedHtml: string | null = `<p>${translatedText}</p>`
): void {
  connection.prepare(`
    INSERT INTO translations (
      block_id, target_language, style, context_mode,
      translated_text, translated_html
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (block_id, target_language, style, context_mode)
    DO UPDATE SET
      translated_text = excluded.translated_text,
      translated_html = excluded.translated_html
  `).run(
    blockId,
    translationSettings.targetLanguage,
    translationSettings.style,
    translationSettings.contextMode,
    translatedText,
    translatedHtml
  );
}

function saved(
  connection: Connection,
  translationSettings: TranslationOptions = settings
): Map<number, string> {
  // getFormattedChapterTranslations expects a TranslationKey,
  // which includes an otherwise unused blockId field.
  return getFormattedChapterTranslations(
    blocks.map((block) => block.id),
    { blockId: 0, ...translationSettings },
    connection
  );
}

function row(
  connection: Connection,
  blockId: number,
  translationSettings: TranslationOptions = settings
): { translated_text: string; translated_html: string | null } | undefined {
  return connection.prepare(`
    SELECT translated_text, translated_html
    FROM translations
    WHERE block_id = ?
      AND target_language = ?
      AND style = ?
      AND context_mode = ?
  `).get(
    blockId,
    translationSettings.targetLanguage,
    translationSettings.style,
    translationSettings.contextMode
  ) as { translated_text: string; translated_html: string | null } | undefined;
}

function apiError(
  status: number,
  extra: Record<string, unknown> = {}
): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status, ...extra });
}

interface SimulatedBatchOptions {
  translate: (block: Block) => Promise<string>;
  translationSettings?: TranslationOptions;
  batchSize?: number;
  beforeSave?: (block: Block) => Promise<void>;
}

/**
 * Test-only orchestration combining the real lock, cache selection and
 * retry helpers with a fake API and an in-memory SQLite save.
 *
 * This intentionally does NOT call the real background worker; it checks
 * its component contracts without starting a server or spending tokens.
 */
async function simulatedBatch(
  state: Fixture,
  options: SimulatedBatchOptions
): Promise<number[]> {
  const translationSettings = options.translationSettings ?? settings;

  return runExclusiveTranslation(
    state.bookId,
    translationSettings,
    async () => {
      // Crucially, cache selection happens after acquiring the lock.
      const complete = saved(state.connection, translationSettings);
      const pending = selectPendingChapterBlocks(
        blocks,
        complete,
        options.batchSize ?? 3
      );
      const processed: number[] = [];

      for (const block of pending) {
        const translatedText = await retryTransientApiRequest(
          () => options.translate(block),
          { maxAttempts: 3, sleep: async () => {} }
        );
        if (!translatedText.trim()) {
          throw new Error("Simulated empty translation");
        }
        await options.beforeSave?.(block);
        save(state.connection, block.id, translatedText, translationSettings);
        processed.push(block.id);
      }

      return processed;
    }
  );
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("recovers from HTTP 429 without duplicating a saved translation", async () => {
  const state = fixture();
  try {
    let calls = 0;
    const processed = await simulatedBatch(state, {
      batchSize: 1,
      translate: async () => {
        if (++calls === 1) throw apiError(429);
        return "Un";
      },
    });
    assert.deepEqual(processed, [101]);
    assert.equal(calls, 2);
    assert.equal(row(state.connection, 101)?.translated_text, "Un");
    assert.equal(saved(state.connection).size, 1);
  } finally {
    state.connection.close();
  }
});

test("exhausted HTTP 503 retries leave no unfinished save", async () => {
  const state = fixture();
  try {
    let attempts = 0;
    await assert.rejects(
      simulatedBatch(state, {
        translate: async () => {
          attempts++;
          throw apiError(503);
        },
      }),
      /HTTP 503/
    );
    assert.equal(attempts, 3);
    assert.equal(saved(state.connection).size, 0);
    assert.equal(isTranslationLocked(state.bookId, settings), false);
  } finally {
    state.connection.close();
  }
});

test("permanent HTTP 401 stops without retries or saved results", async () => {
  const state = fixture();
  try {
    let calls = 0;
    await assert.rejects(
      simulatedBatch(state, {
        translate: async () => {
          calls++;
          throw apiError(401);
        },
      }),
      /HTTP 401/
    );
    assert.equal(calls, 1);
    assert.equal(saved(state.connection).size, 0);
  } finally {
    state.connection.close();
  }
});

test("insufficient quota is not retried even when HTTP status is 429", async () => {
  const state = fixture();
  try {
    let calls = 0;
    await assert.rejects(
      simulatedBatch(state, {
        translate: async () => {
          calls++;
          throw apiError(429, { error: { code: "insufficient_quota" } });
        },
      }),
      /HTTP 429/
    );
    assert.equal(calls, 1);
    assert.equal(saved(state.connection).size, 0);
  } finally {
    state.connection.close();
  }
});

test("completed blocks are skipped and the three-block batch limit is kept", async () => {
  const state = fixture();
  try {
    save(state.connection, 101, "Original saved translation");
    const requested: number[] = [];
    const processed = await simulatedBatch(state, {
      translate: async (block) => {
        requested.push(block.id);
        return `French ${block.id}`;
      },
    });
    assert.deepEqual(processed, [102, 103, 104]);
    assert.deepEqual(requested, [102, 103, 104]);
    assert.equal(row(state.connection, 101)?.translated_text, "Original saved translation");
    assert.deepEqual([...saved(state.connection).keys()], [101, 102, 103, 104]);
  } finally {
    state.connection.close();
  }
});

test("an interrupted batch keeps earlier saves and resumes from the gap", async () => {
  const state = fixture();
  try {
    await assert.rejects(
      simulatedBatch(state, {
        translate: async (block) => {
          if (block.id === 103) throw apiError(401);
          return `French ${block.id}`;
        },
      }),
      /HTTP 401/
    );
    assert.deepEqual([...saved(state.connection).keys()], [101, 102]);

    const resumedCalls: number[] = [];
    const resumed = await simulatedBatch(state, {
      translate: async (block) => {
        resumedCalls.push(block.id);
        return `Resumed ${block.id}`;
      },
    });
    assert.deepEqual(resumed, [103, 104, 105]);
    assert.deepEqual(resumedCalls, [103, 104, 105]);
    assert.equal(row(state.connection, 101)?.translated_text, "French 101");
    assert.equal(saved(state.connection).size, 5);
  } finally {
    state.connection.close();
  }
});

test("an incomplete saved XHTML record is reselected after interruption", async () => {
  const state = fixture();
  try {
    save(state.connection, 101, "Old incomplete text", settings, "");
    save(state.connection, 102, "Already complete");

    const requested: number[] = [];
    await simulatedBatch(state, {
      batchSize: 1,
      translate: async (block) => {
        requested.push(block.id);
        return "Repaired";
      },
    });
    assert.deepEqual(requested, [101]);
    assert.equal(row(state.connection, 101)?.translated_html, "<p>Repaired</p>");
    assert.equal(row(state.connection, 102)?.translated_text, "Already complete");
  } finally {
    state.connection.close();
  }
});

test("a SQLite insert failure saves no partial result and releases the lock", async () => {
  const state = fixture();
  try {
    state.connection.exec(`
      CREATE TRIGGER fail_insert BEFORE INSERT ON translations
      BEGIN SELECT RAISE(ABORT, 'simulated database write failure'); END;
    `);
    await assert.rejects(
      simulatedBatch(state, {
        batchSize: 1,
        translate: async () => "Un",
      }),
      /simulated database write failure/
    );
    assert.equal(row(state.connection, 101), undefined);
    assert.equal(isTranslationLocked(state.bookId, settings), false);

    state.connection.exec("DROP TRIGGER fail_insert");
    assert.deepEqual(
      await simulatedBatch(state, {
        batchSize: 1,
        translate: async () => "Un",
      }),
      [101]
    );
  } finally {
    state.connection.close();
  }
});

test("a failed SQLite update preserves an older incomplete record", async () => {
  const state = fixture();
  try {
    save(state.connection, 101, "Old text", settings, "");
    state.connection.exec(`
      CREATE TRIGGER fail_update BEFORE UPDATE ON translations
      BEGIN SELECT RAISE(ABORT, 'simulated database update failure'); END;
    `);
    await assert.rejects(
      simulatedBatch(state, {
        batchSize: 1,
        translate: async () => "New text",
      }),
      /simulated database update failure/
    );
    assert.deepEqual(row(state.connection, 101), {
      translated_text: "Old text",
      translated_html: "",
    });
  } finally {
    state.connection.close();
  }
});

test("restart recovery pauses a running job without erasing translations", () => {
  const state = fixture();
  try {
    const job = state.jobs.getOrCreate(state.bookId, settings);
    state.jobs.setStatus(job.id, "running");
    save(state.connection, 101, "Un");
    save(state.connection, 102, "Deux");

    // Simulate startup after a crash: the job row still says running.
    assert.equal(state.jobs.recoverInterruptedJobs(), 1);
    assert.equal(state.jobs.getById(job.id)?.status, "paused");
    assert.match(state.jobs.getById(job.id)?.lastError ?? "", /restart/i);
    assert.deepEqual([...saved(state.connection).keys()], [101, 102]);
    assert.equal(state.jobs.recoverInterruptedJobs(), 0);
  } finally {
    state.connection.close();
  }
});

test("restart recovery leaves completed, paused and failed jobs unchanged", () => {
  const state = fixture();
  try {
    const completed = state.jobs.getOrCreate(state.bookId, settings);
    const paused = state.jobs.getOrCreate(state.bookId, {
      ...settings, targetLanguage: "German",
    });
    const failed = state.jobs.getOrCreate(state.bookId, {
      ...settings, targetLanguage: "Spanish",
    });
    state.jobs.setStatus(completed.id, "completed");
    state.jobs.setStatus(paused.id, "paused", "User paused");
    state.jobs.setStatus(failed.id, "failed", "Bad credentials");

    assert.equal(state.jobs.recoverInterruptedJobs(), 0);
    assert.equal(state.jobs.getById(completed.id)?.status, "completed");
    assert.equal(state.jobs.getById(paused.id)?.lastError, "User paused");
    assert.equal(state.jobs.getById(failed.id)?.lastError, "Bad credentials");
  } finally {
    state.connection.close();
  }
});

test("a simultaneous operation cannot make a duplicate API request", async () => {
  const state = fixture();
  const started = deferred();
  const finish = deferred();
  let secondCalled = false;
  try {
    const first = simulatedBatch(state, {
      batchSize: 1,
      translate: async () => "Un",
      beforeSave: async () => {
        started.resolve();
        await finish.promise;
      },
    });
    await started.promise;
    try {
      await assert.rejects(
        simulatedBatch(state, {
          batchSize: 1,
          translate: async () => {
            secondCalled = true;
            return "Duplicate";
          },
        }),
        TranslationOperationConflictError
      );
      assert.equal(secondCalled, false);
    } finally {
      finish.resolve();
      await first;
    }
    assert.equal(row(state.connection, 101)?.translated_text, "Un");
    assert.equal(saved(state.connection).size, 1);
  } finally {
    finish.resolve();
    state.connection.close();
  }
});

test("a failed request releases the guard so the user can retry", async () => {
  const state = fixture();
  try {
    await assert.rejects(
      simulatedBatch(state, {
        batchSize: 1,
        translate: async () => { throw apiError(503); },
      }),
      /HTTP 503/
    );
    assert.equal(isTranslationLocked(state.bookId, settings), false);
    assert.deepEqual(
      await simulatedBatch(state, {
        batchSize: 1,
        translate: async () => "Successful retry",
      }),
      [101]
    );
  } finally {
    state.connection.close();
  }
});

test("different target languages use independent caches and locks", async () => {
  const state = fixture();
  const started = deferred();
  const finish = deferred();
  const german: TranslationOptions = {
    ...settings,
    targetLanguage: "German",
  };
  try {
    const frenchOperation = simulatedBatch(state, {
      batchSize: 1,
      translate: async () => "Un",
      beforeSave: async () => {
        started.resolve();
        await finish.promise;
      },
    });
    await started.promise;
    try {
      const germanResult = await simulatedBatch(state, {
        translationSettings: german,
        batchSize: 1,
        translate: async () => "Eins",
      });
      assert.deepEqual(germanResult, [101]);
    } finally {
      finish.resolve();
      await frenchOperation;
    }
    assert.equal(row(state.connection, 101)?.translated_text, "Un");
    assert.equal(row(state.connection, 101, german)?.translated_text, "Eins");
  } finally {
    finish.resolve();
    state.connection.close();
  }
});

test("repeated requests reuse one persistent job record", () => {
  const state = fixture();
  try {
    const first = state.jobs.getOrCreate(state.bookId, settings);
    const second = state.jobs.getOrCreate(state.bookId, settings);
    assert.equal(first.id, second.id);
    const count = state.connection.prepare(`
      SELECT COUNT(*) AS total FROM book_translation_jobs
    `).get() as { total: number };
    assert.equal(count.total, 1);
  } finally {
    state.connection.close();
  }
});
