import test from "node:test";
import assert from "node:assert/strict";

import {
  acquireTranslationLock,
  isTranslationLocked,
} from "../services/translationProcessingLock.js";

import {
  runExclusiveTranslation,
  TranslationOperationConflictError,
} from "../services/translationOperationGuard.js";

const settings = {
  targetLanguage: "French",
  style: "literary" as const,
  contextMode: "previous" as const,
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("returns the operation result and releases its lock", async () => {
  const result = await runExclusiveTranslation(201, settings, async () => {
    assert.equal(isTranslationLocked(201, settings), true);
    return "translated";
  });

  assert.equal(result, "translated");
  assert.equal(isTranslationLocked(201, settings), false);
});

test("rejects a simultaneous translation of the same book and settings", async () => {
  const started = deferred();
  const finish = deferred();
  let secondCalled = false;

  const first = runExclusiveTranslation(202, settings, async () => {
    started.resolve();
    await finish.promise;
    return "first";
  });

  await started.promise;
  try {
    await assert.rejects(
      runExclusiveTranslation(202, settings, async () => {
        secondCalled = true;
        return "second";
      }),
      TranslationOperationConflictError
    );
    assert.equal(secondCalled, false);
  } finally {
    finish.resolve();
    await first;
  }
});

test("conflict errors have HTTP status 409", () => {
  const error = new TranslationOperationConflictError();
  assert.equal(error.statusCode, 409);
  assert.match(error.message, /already processing/i);
});

test("releases a lock when the operation throws", async () => {
  await assert.rejects(
    runExclusiveTranslation(203, settings, async () => {
      throw new Error("API unavailable");
    }),
    /API unavailable/
  );
  assert.equal(isTranslationLocked(203, settings), false);
});

test("releases a lock after an asynchronous rejection", async () => {
  await assert.rejects(
    runExclusiveTranslation(204, settings, async () => {
      await Promise.resolve();
      throw new Error("Database write failed");
    }),
    /Database write failed/
  );
  assert.equal(isTranslationLocked(204, settings), false);
});

test("different books can translate concurrently", async () => {
  const started = deferred();
  const finish = deferred();
  const first = runExclusiveTranslation(205, settings, async () => {
    started.resolve();
    await finish.promise;
  });
  await started.promise;
  try {
    assert.equal(
      await runExclusiveTranslation(206, settings, async () => "other book"),
      "other book"
    );
  } finally {
    finish.resolve();
    await first;
  }
});

test("different target languages use separate saved-translation locks", async () => {
  const release = acquireTranslationLock(207, settings);
  assert.ok(release);
  try {
    assert.equal(
      await runExclusiveTranslation(
        207,
        { ...settings, targetLanguage: "German" },
        async () => "German result"
      ),
      "German result"
    );
  } finally {
    release();
  }
});

test("different styles use separate saved-translation locks", async () => {
  const release = acquireTranslationLock(208, settings);
  assert.ok(release);
  try {
    assert.equal(
      await runExclusiveTranslation(
        208,
        { ...settings, style: "faithful" },
        async () => "faithful result"
      ),
      "faithful result"
    );
  } finally {
    release();
  }
});

test("conflicts with an existing background worker lock", async () => {
  const releaseWorker = acquireTranslationLock(209, settings);
  assert.ok(releaseWorker);
  try {
    await assert.rejects(
      runExclusiveTranslation(209, settings, async () => "should not run"),
      TranslationOperationConflictError
    );
  } finally {
    releaseWorker();
  }
});

test("allows retry after an earlier operation finishes", async () => {
  assert.equal(
    await runExclusiveTranslation(210, settings, async () => 1),
    1
  );
  assert.equal(
    await runExclusiveTranslation(210, settings, async () => 2),
    2
  );
});
