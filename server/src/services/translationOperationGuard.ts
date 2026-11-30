import type {
  TranslationOptions,
} from "./translationService.js";

import {
  acquireTranslationLock,
} from "./translationProcessingLock.js";

/** Returned when another operation is processing the same book/settings. */
export class TranslationOperationConflictError extends Error {
  readonly statusCode = 409;

  constructor() {
    super(
      "Another translation operation is already processing " +
      "this book with these settings. Try again once it finishes."
    );
    this.name = "TranslationOperationConflictError";
  }
}

/**
 * Runs an entire translation operation under the same lock used by
 * background jobs and glossary retranslation.
 *
 * The lock is acquired before checking the translation cache and
 * held until any API request AND database save have finished.
 *
 * This is a process-local lock. Run only one backend process against
 * a given SQLite database; multi-process use requires database leases.
 */
export async function runExclusiveTranslation<T>(
  bookId: number,
  settings: TranslationOptions,
  operation: () => Promise<T>
): Promise<T> {
  const release = acquireTranslationLock(bookId, settings);

  if (!release) {
    throw new TranslationOperationConflictError();
  }

  try {
    return await operation();
  } finally {
    release();
  }
}
