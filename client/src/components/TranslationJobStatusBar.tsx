import { useEffect, useState } from "react";
import type { TranslationOptions } from "./TranslationSettings";
import {
  parseJobSnapshot,
  presentJobProgress,
  type JobSnapshot,
} from "../navigation/jobProgressPresentation";
import "./TranslationJobStatusBar.css";

interface TranslationJobStatusBarProps {
  bookId: number;
  settings: TranslationOptions;
  onOpenTranslate: () => void;
  onOpenReview: () => void;
}

/**
 * A read-only status summary shown on every workspace view.
 * The existing FullBookTranslator remains responsible for start/pause/resume.
 */
export default function TranslationJobStatusBar({
  bookId,
  settings,
  onOpenTranslate,
  onOpenReview,
}: TranslationJobStatusBarProps) {
  const [snapshot, setSnapshot] = useState<JobSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let inFlight = false;
    let pendingRefresh = false;

    const query = new URLSearchParams({
      targetLanguage: settings.targetLanguage,
      style: settings.style,
      contextMode: settings.contextMode,
    });

    async function poll() {
      if (!active) return;
      if (inFlight) {
        pendingRefresh = true;
        return;
      }
      inFlight = true;
      try {
        const response = await fetch(
          `/api/translation-jobs/by-book/${bookId}?${query.toString()}`,
          { signal: controller.signal },
        );
        if (!response.ok) {
          const data: unknown = await response.json().catch(() => null);
          const body = data !== null && typeof data === "object" && "error" in data
            ? (data as {error?: unknown}).error
            : null;
          throw new Error(
            typeof body === "string" ? body : `Progress request failed (${response.status}).`,
          );
        }
        const result = parseJobSnapshot(await response.json());
        if (!active) return;
        // Ignore a response for a different book rather than showing incorrect progress.
        if (result.progress.bookId !== bookId) {
          throw new Error("The server returned progress for a different book.");
        }
        setSnapshot(result);
        setLastUpdated(new Date());
        setError("");
      } catch (caught) {
        if (!active || controller.signal.aborted) return;
        setError(
          caught instanceof Error ? caught.message : "Unable to refresh translation progress.",
        );
      } finally {
        inFlight = false;
        if (active) {
          setLoading(false);
          if (pendingRefresh) {
            pendingRefresh = false;
            void poll();
          }
        }
      }
    }

    void poll();
    const intervalId = window.setInterval(() => {
      if (!document.hidden) void poll();
    }, 5000);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [
    bookId,
    settings.targetLanguage,
    settings.style,
    settings.contextMode,
    refreshVersion,
  ]);

  const presentation = snapshot ? presentJobProgress(snapshot) : null;
  const progress = snapshot?.progress;
  const isStale = Boolean(error && snapshot);

  return (
    <section className="job-status-panel" aria-label="Book translation progress">
      <div className="job-status-topline">
        <div className="job-status-heading">
          <span className="job-status-eyebrow">Book progress · {settings.targetLanguage}</span>
          <h2 className="job-status-title" aria-live="polite">
            {presentation?.title ?? (loading ? "Checking translation progress…" : "Progress unavailable")}
          </h2>
        </div>
        <div className="job-status-actions">
          {presentation && (
            <button
              type="button"
              className="job-status-open"
              onClick={presentation.actionView === "review" ? onOpenReview : onOpenTranslate}
            >
              {presentation.actionLabel}
            </button>
          )}
          <button
            type="button"
            className="job-status-refresh"
            onClick={() => setRefreshVersion(v => v + 1)}
          >
            Refresh status
          </button>
        </div>
      </div>

      {presentation && progress && (
        <>
          <p className="job-status-message">{presentation.message}</p>
          <div className="job-status-counts">
            <strong>{presentation.percent}%</strong>
            <span>{presentation.completed} of {presentation.total} text passages</span>
            <span>{presentation.chaptersComplete} of {presentation.chapterCount} sections complete</span>
          </div>
          <progress
            className="job-status-progress"
            value={presentation.completed}
            max={Math.max(presentation.total, 1)}
            aria-label="Translated text passages"
          />
          {presentation.state === "running" && presentation.nextSection !== null && (
            <p className="job-status-hint">Next unfinished section: {presentation.nextSection}</p>
          )}
          {presentation.error && (
            <p className="job-status-job-error" role="alert">Job error: {presentation.error}</p>
          )}
          {progress.chapters.length > 0 && (
            <details className="job-status-sections">
              <summary>View progress by section</summary>
              <ol>
                {progress.chapters.map((chapter, index) => (
                  <li key={chapter.chapterId}>
                    <span>Section {index + 1}</span>
                    <span>
                      {chapter.completed} / {chapter.total} passages
                      {chapter.finished ? " · Complete" : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}

      {error && (
        <p className="job-status-fetch-error" role="alert">
          {isStale ? "Unable to refresh status. Showing the last saved snapshot: " : "Unable to load progress: "}
          {error}
        </p>
      )}
      {lastUpdated && (
        <p className="job-status-updated">
          {isStale ? "Last successful check" : "Checked"} at{" "}
          <time dateTime={lastUpdated.toISOString()}>
            {lastUpdated.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
          </time>
        </p>
      )}
    </section>
  );
}
