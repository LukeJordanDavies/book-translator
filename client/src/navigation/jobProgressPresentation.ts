/**
 * Milestone 16 / Step 2.
 * Interpret the existing read-only /api/translation-jobs/by-book/:bookId response.
 * This module has no React or browser dependencies so it can be tested with node:test.
 */

export type JobStatus = "pending" | "running" | "paused" | "completed" | "failed";

export interface TranslationJob {
  id: number;
  status: JobStatus;
  lastError: string | null;
}

export interface ChapterProgress {
  chapterId: number;
  position: number;
  total: number;
  completed: number;
  remaining: number;
  finished: boolean;
}

export interface BookTranslationProgress {
  bookId: number;
  chapterCount: number;
  completedChapters: number;
  totalBlocks: number;
  translatedBlocks: number;
  remainingBlocks: number;
  percentage: number;
  finished: boolean;
  nextChapterId: number | null;
  chapters: ChapterProgress[];
}

export interface JobSnapshot {
  job: TranslationJob | null;
  progress: BookTranslationProgress;
}

export type DisplayState =
  | "not-started"
  | "running"
  | "pending"
  | "paused"
  | "failed"
  | "completed"
  | "needs-attention"
  | "empty";

export interface ProgressPresentation {
  state: DisplayState;
  title: string;
  message: string;
  actionLabel: string;
  actionView: "translate" | "review";
  percent: number;
  completed: number;
  total: number;
  chaptersComplete: number;
  chapterCount: number;
  nextSection: number | null;
  error: string | null;
}

const jobStatuses: readonly string[] = [
  "pending", "running", "paused", "completed", "failed",
];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function wholeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function positiveNumber(value: unknown): value is number {
  return wholeNumber(value) && value > 0;
}

/** Reject malformed API responses rather than showing false success/100% progress. */
export function parseJobSnapshot(input: unknown): JobSnapshot {
  const source = record(input);
  const progress = record(source?.progress);

  if (!progress || !positiveNumber(progress.bookId) ||
      !wholeNumber(progress.chapterCount) ||
      !wholeNumber(progress.completedChapters) ||
      !wholeNumber(progress.totalBlocks) ||
      !wholeNumber(progress.translatedBlocks) ||
      !wholeNumber(progress.remainingBlocks) ||
      typeof progress.finished !== "boolean" ||
      !Array.isArray(progress.chapters) ||
      !(progress.nextChapterId === null || positiveNumber(progress.nextChapterId)) ||
      progress.completedChapters > progress.chapterCount ||
      progress.translatedBlocks > progress.totalBlocks ||
      progress.remainingBlocks > progress.totalBlocks) {
    throw new Error("The server returned invalid translation progress.");
  }

  const chapters: ChapterProgress[] = progress.chapters.map((value: unknown) => {
    const chapter = record(value);
    if (!chapter || !positiveNumber(chapter.chapterId) ||
        !wholeNumber(chapter.position) ||
        !wholeNumber(chapter.total) ||
        !wholeNumber(chapter.completed) ||
        !wholeNumber(chapter.remaining) ||
        typeof chapter.finished !== "boolean" ||
        chapter.completed > chapter.total ||
        chapter.remaining > chapter.total) {
      throw new Error("The server returned invalid chapter progress.");
    }
    return {
      chapterId: chapter.chapterId,
      position: chapter.position,
      total: chapter.total,
      completed: chapter.completed,
      remaining: chapter.remaining,
      finished: chapter.finished,
    };
  });

  // The API normally includes percentage; derive our displayed value from the
  // block counts instead so it is always safe and consistent.
  const apiJob = source?.job;
  let job: TranslationJob | null = null;
  if (apiJob !== null) {
    const value = record(apiJob);
    if (!value || !positiveNumber(value.id) ||
        typeof value.status !== "string" ||
        !jobStatuses.includes(value.status) ||
        !(value.lastError === null || typeof value.lastError === "string")) {
      throw new Error("The server returned invalid translation job status.");
    }
    job = {
      id: value.id,
      status: value.status as JobStatus,
      lastError: value.lastError as string | null,
    };
  }

  return {
    job,
    progress: {
      bookId: progress.bookId,
      chapterCount: progress.chapterCount,
      completedChapters: progress.completedChapters,
      totalBlocks: progress.totalBlocks,
      translatedBlocks: progress.translatedBlocks,
      remainingBlocks: progress.remainingBlocks,
      percentage: progress.totalBlocks === 0
        ? 0
        : Math.round(100 * progress.translatedBlocks / progress.totalBlocks),
      finished: progress.finished,
      nextChapterId: progress.nextChapterId,
      chapters,
    },
  };
}

export function presentJobProgress(snapshot: JobSnapshot): ProgressPresentation {
  const { job, progress } = snapshot;
  const core = {
    percent: progress.totalBlocks === 0 ? 0 :
      Math.round(100 * progress.translatedBlocks / progress.totalBlocks),
    completed: progress.translatedBlocks,
    total: progress.totalBlocks,
    chaptersComplete: progress.completedChapters,
    chapterCount: progress.chapterCount,
    nextSection: (() => {
      const index = progress.chapters.findIndex(
        chapter => chapter.chapterId === progress.nextChapterId,
      );
      return index >= 0 ? index + 1 : null;
    })(),
    error: job?.lastError?.trim() || null,
  };

  if (progress.totalBlocks === 0) {
    return {
      ...core, state: "empty", title: "No text to translate",
      message: "This book has no supported text passages.",
      actionLabel: "Open translation tools", actionView: "translate",
    };
  }
  if (progress.finished && progress.translatedBlocks === progress.totalBlocks) {
    return {
      ...core, state: "completed", title: "All passages translated",
      message: "Review the translated passages and run the quality and export checks.",
      actionLabel: "Review translations", actionView: "review", error: null,
    };
  }
  switch (job?.status) {
    case "running":
      return {
        ...core, state: "running", title: "Translation in progress",
        message: "Your server is translating this book. Progress updates automatically.",
        actionLabel: "Manage translation", actionView: "translate", error: null,
      };
    case "pending":
      return {
        ...core, state: "pending", title: "Translation pending",
        message: "The job is waiting to start. Open Translate for its controls.",
        actionLabel: "Manage translation", actionView: "translate", error: null,
      };
    case "paused":
      return {
        ...core, state: "paused", title: "Translation paused",
        message: "Your saved progress is intact. Open Translate when you want to resume.",
        actionLabel: "Resume from Translate", actionView: "translate",
      };
    case "failed":
      return {
        ...core, state: "failed", title: "Translation stopped",
        message: "Your saved passages remain available. Check the error and resume from Translate.",
        actionLabel: "View job controls", actionView: "translate",
      };
    case "completed":
      return {
        ...core, state: "needs-attention", title: "More passages need translation",
        message: "The job was marked complete, but some passages still need translating.",
        actionLabel: "Open translation tools", actionView: "translate", error: null,
      };
    default:
      return {
        ...core, state: "not-started", title: progress.translatedBlocks > 0
          ? "Partly translated" : "Ready to translate",
        message: progress.translatedBlocks > 0
          ? "Some passages are saved. You can start a full-book job to complete the rest."
          : "No full-book translation job has been started for these settings.",
        actionLabel: "Open translation tools", actionView: "translate", error: null,
      };
  }
}
