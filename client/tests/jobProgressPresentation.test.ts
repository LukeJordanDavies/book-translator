import test from "node:test";
import assert from "node:assert/strict";
import {
  parseJobSnapshot,
  presentJobProgress,
  type JobSnapshot,
  type JobStatus,
} from "../src/navigation/jobProgressPresentation.ts";

function sample(status: JobStatus | null = null, completed = 4, total = 10): JobSnapshot {
  return {
    job: status === null ? null : { id: 12, status, lastError: null },
    progress: {
      bookId: 6,
      chapterCount: 2,
      completedChapters: completed === total ? 2 : completed >= 5 ? 1 : 0,
      totalBlocks: total,
      translatedBlocks: completed,
      remainingBlocks: total - completed,
      percentage: total > 0 ? Math.round(100 * completed / total) : 0,
      finished: total > 0 && completed === total,
      nextChapterId: completed === total ? null : completed < 5 ? 9 : 10,
      chapters: [
        { chapterId: 9, position: 0, total: 5, completed: Math.min(5, completed),
          remaining: 5 - Math.min(5, completed), finished: completed >= 5 },
        { chapterId: 10, position: 1, total: Math.max(0, total - 5),
          completed: Math.max(0, completed - 5),
          remaining: Math.max(0, total - 5 - Math.max(0, completed - 5)),
          finished: completed === total },
      ],
    },
  };
}

function clone(value: unknown): any {
  return JSON.parse(JSON.stringify(value));
}

test("accepts the response shape provided by /by-book/:bookId", () => {
  const value = sample("running");
  assert.deepEqual(parseJobSnapshot(value), value);
});

test("accepts no job while still showing individual passage progress", () => {
  assert.equal(parseJobSnapshot(sample()).job, null);
});

test("ignores untrusted percentage and recomputes it from saved counts", () => {
  const value = sample("running");
  value.progress.percentage = 999;
  assert.equal(parseJobSnapshot(value).progress.percentage, 40);
});

test("rejects null server payload", () => {
  assert.throws(() => parseJobSnapshot(null), /invalid translation progress/i);
});

test("rejects missing job field", () => {
  const value = clone(sample());
  delete value.job;
  assert.throws(() => parseJobSnapshot(value), /invalid translation job status/i);
});

test("rejects a malformed job status", () => {
  const value = clone(sample("running"));
  value.job.status = "bogus";
  assert.throws(() => parseJobSnapshot(value), /invalid translation job status/i);
});

test("rejects an invalid status error field", () => {
  const value = clone(sample("failed"));
  value.job.lastError = { secret: 1 };
  assert.throws(() => parseJobSnapshot(value), /invalid translation job status/i);
});

test("rejects negative passage totals", () => {
  const value = clone(sample());
  value.progress.totalBlocks = -1;
  assert.throws(() => parseJobSnapshot(value), /invalid translation progress/i);
});

test("rejects translated count greater than total", () => {
  const value = clone(sample());
  value.progress.translatedBlocks = 11;
  assert.throws(() => parseJobSnapshot(value), /invalid translation progress/i);
});

test("rejects malformed chapter list", () => {
  const value = clone(sample());
  value.progress.chapters = "not a list";
  assert.throws(() => parseJobSnapshot(value), /invalid translation progress/i);
});

test("rejects malformed per-chapter counts", () => {
  const value = clone(sample());
  value.progress.chapters[0].completed = 90;
  assert.throws(() => parseJobSnapshot(value), /invalid chapter progress/i);
});

test("rejects an impossible next chapter ID", () => {
  const value = clone(sample());
  value.progress.nextChapterId = -1;
  assert.throws(() => parseJobSnapshot(value), /invalid translation progress/i);
});

test("shows ready to translate with no job or saved passages", () => {
  const result = presentJobProgress(sample(null, 0));
  assert.equal(result.state, "not-started");
  assert.equal(result.title, "Ready to translate");
});

test("shows partial progress when passages were translated individually", () => {
  const result = presentJobProgress(sample());
  assert.equal(result.state, "not-started");
  assert.equal(result.title, "Partly translated");
  assert.equal(result.completed, 4);
});

test("shows translating status with link to existing controls", () => {
  const result = presentJobProgress(sample("running"));
  assert.equal(result.state, "running");
  assert.equal(result.actionView, "translate");
  assert.equal(result.percent, 40);
});

test("pending jobs do not appear as running", () => {
  assert.equal(presentJobProgress(sample("pending")).state, "pending");
});

test("paused jobs preserve saved progress", () => {
  const result = presentJobProgress(sample("paused"));
  assert.equal(result.state, "paused");
  assert.equal(result.completed, 4);
  assert.match(result.message, /saved progress/i);
});

test("paused jobs show the saved job error when available", () => {
  const value = sample("paused");
  if (value.job) value.job.lastError = "Connection was interrupted";
  assert.equal(presentJobProgress(value).error, "Connection was interrupted");
});

test("failed jobs show saved error and keep progress intact", () => {
  const value = sample("failed");
  if (value.job) value.job.lastError = "Translation request timed out";
  const result = presentJobProgress(value);
  assert.equal(result.state, "failed");
  assert.equal(result.error, "Translation request timed out");
  assert.equal(result.completed, 4);
});

test("completed progress routes to Review instead of restarting AI", () => {
  const result = presentJobProgress(sample("completed", 10));
  assert.equal(result.state, "completed");
  assert.equal(result.actionView, "review");
  assert.equal(result.percent, 100);
});

test("completed passages without a full-book job still count as complete", () => {
  assert.equal(presentJobProgress(sample(null, 10)).state, "completed");
});

test("completed job with missing passages signals attention", () => {
  const result = presentJobProgress(sample("completed", 9));
  assert.equal(result.state, "needs-attention");
  assert.equal(result.actionView, "translate");
});

test("zero supported passages are not described as completed", () => {
  const value = sample(null, 0, 0);
  value.progress.chapters = [];
  value.progress.nextChapterId = null;
  const result = presentJobProgress(value);
  assert.equal(result.state, "empty");
  assert.equal(result.percent, 0);
});

test("next section is determined from chapter ID rather than database index", () => {
  const result = presentJobProgress(sample("running", 7));
  assert.equal(result.nextSection, 2);
});

test("missing next chapter does not invent a section", () => {
  const value = sample("running");
  value.progress.nextChapterId = 999;
  assert.equal(presentJobProgress(value).nextSection, null);
});
