import { useEffect, useState } from "react";

import type { TranslationOptions } from "./TranslationSettings";
import "./ChapterReader.css";

interface ContentBlock {
  id: string;
  databaseId: number;
  type: "heading" | "paragraph";
  tagName: string;
  text: string;
}

interface ChapterReaderProps {
  bookId: number;
  chapterId: string;
  chapterTitle: string;
  blocks: ContentBlock[];
  settings: TranslationOptions;
  refreshKey: number;
}

interface SavedTranslation {
  blockId: number;
  translatedText: string;
}

interface EditableTextPart {
  index: number;
  text: string;
}

interface ReviewBlockState {
  blockId: number;
  hasTranslation: boolean;
  exportable: boolean;
  isManualEdit: boolean;
}

interface ChapterReview {
  total: number;
  translated: number;
  missing: number;
  missingXhtml: number;
  manuallyCorrected: number;
  translationComplete: boolean;
  blocks: ReviewBlockState[];
}

interface BookReview {
  total: number;
  translated: number;
  missing: number;
  missingXhtml: number;
  manuallyCorrected: number;
  translationComplete: boolean;
  acknowledgedQualityIssues: number;
}

interface ManualEditPreview {
  blockId: number;
  version: string;
  translatedText: string;
  parts: EditableTextPart[];
}

async function readError(response: Response): Promise<string> {
  const json = await response.json().catch(() => ({})) as { error?: string };
  return json.error || `Request failed (${response.status})`;
}

type ReviewFilter = "all" | "translated" | "missing" | "manual";
type ReviewMode = "all" | "focus";

function hasTranslation(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export default function ChapterReader({
  bookId,
  chapterId,
  chapterTitle,
  blocks,
  settings,
  refreshKey,
}: ChapterReaderProps) {
  const [translations, setTranslations] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<ReviewMode>("all");
  const [focusedBlockId, setFocusedBlockId] = useState<number | null>(null);
  const [editingBlockId, setEditingBlockId] = useState<number | null>(null);
  const [editVersion, setEditVersion] = useState("");
  const [editParts, setEditParts] = useState<EditableTextPart[]>([]);
  const [originalEditParts, setOriginalEditParts] = useState<EditableTextPart[]>([]);
  const [editLoading, setEditLoading] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [review, setReview] = useState<ChapterReview | null>(null);
  const [bookReview, setBookReview] = useState<BookReview | null>(null);
  const [bookReviewLoading, setBookReviewLoading] = useState(false);
  const [reviewActionLoading, setReviewActionLoading] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { targetLanguage, style, contextMode } = settings;

  function closeEditor() {
    setEditingBlockId(null);
    setEditParts([]);
    setOriginalEditParts([]);
    setEditVersion("");
    setEditError("");
  }

  // Reset the review controls when the user opens another chapter.
  useEffect(() => {
    setFilter("all");
    setSearch("");
    setMode("all");
    setFocusedBlockId(null);
    setEditingBlockId(null);
    setEditParts([]);
    setOriginalEditParts([]);
    setEditVersion("");
    setEditError("");
    setSavedMessage("");
    setBookReview(null);
    setReview(null);
  }, [bookId, chapterId, targetLanguage, style, contextMode]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadTranslations() {
      setLoading(true);
      setError("");
      setTranslations({});
      setReview(null);
      setBookReview(null);

      const params = new URLSearchParams({
        targetLanguage,
        style,
        contextMode,
      });

      try {
        const [response, reviewResponse] = await Promise.all([
          fetch(`/api/translations/chapter/${bookId}/${encodeURIComponent(chapterId)}?${params}`,
            { signal: controller.signal }),
          fetch(`/api/manual-review/chapter/${bookId}/${encodeURIComponent(chapterId)}?${params}`,
            { signal: controller.signal }),
        ]);

        if (!response.ok || !reviewResponse.ok) {
          throw new Error("Could not load saved translations or review status.");
        }

        const data: { translations: SavedTranslation[] } = await response.json();
        const nextReview: ChapterReview = await reviewResponse.json();
        if (controller.signal.aborted) return;
        setReview(nextReview);

        const nextTranslations: Record<number, string> = {};
        for (const item of data.translations) {
          nextTranslations[item.blockId] = item.translatedText;
        }
        setTranslations(nextTranslations);
      } catch (caught) {
        if (!controller.signal.aborted) {
          setError(caught instanceof Error ? caught.message : "Could not load translations");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadTranslations();
    return () => controller.abort();
  }, [bookId, chapterId, targetLanguage, style, contextMode, refreshKey, reloadKey]);

  async function beginEdit(blockId: number) {
    if (editSaving || editLoading) return;
    if (
      editingBlockId !== null &&
      editParts.some((part, i) => part.text !== originalEditParts[i]?.text) &&
      !window.confirm("Discard your unsaved edits?")
    ) return;

    closeEditor();
    setSavedMessage("");
    setEditLoading(true);
    try {
      const params = new URLSearchParams({ targetLanguage, style, contextMode });
      const response = await fetch(`/api/manual-translations/${blockId}?${params}`);
      if (!response.ok) throw new Error(await readError(response));
      const preview = await response.json() as ManualEditPreview;
      setEditingBlockId(blockId);
      setEditVersion(preview.version);
      setEditParts(preview.parts.map((part) => ({ ...part })));
      setOriginalEditParts(preview.parts.map((part) => ({ ...part })));
      setEditError("");
    } catch (caught) {
      setEditError(caught instanceof Error ? caught.message : "Could not open editor");
    } finally {
      setEditLoading(false);
    }
  }

  async function saveEdit(blockId: number) {
    if (!editVersion || editSaving) return;
    setEditError("");
    setEditSaving(true);
    try {
      const response = await fetch(`/api/manual-translations/${blockId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings,
          expectedVersion: editVersion,
          parts: editParts,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const updated = await response.json() as ManualEditPreview;
      setTranslations((previous) => ({
        ...previous,
        [blockId]: updated.translatedText,
      }));
      closeEditor();
      setBookReview(null);
      setReloadKey((value) => value + 1);
      setSavedMessage(`Saved correction to passage ${blockId}. It is now protected.`);
    } catch (caught) {
      setEditError(caught instanceof Error ? caught.message : "Could not save correction");
    } finally {
      setEditSaving(false);
    }
  }

  async function loadBookReview() {
    if (bookReviewLoading) return;
    setEditError("");
    setBookReviewLoading(true);
    try {
      const params = new URLSearchParams({ targetLanguage, style, contextMode });
      const response = await fetch(`/api/manual-review/book/${bookId}?${params}`);
      if (!response.ok) throw new Error(await readError(response));
      setBookReview(await response.json() as BookReview);
    } catch (caught) {
      setEditError(caught instanceof Error ? caught.message : "Could not load book review");
    } finally {
      setBookReviewLoading(false);
    }
  }

  async function releaseProtection(blockId: number) {
    if (editSaving || editLoading || reviewActionLoading !== null || editingBlockId !== null) return;
    const ok = window.confirm(
      "Release protection for this passage? Your correction will remain saved, " +
      "but a future AI retranslation may replace it."
    );
    if (!ok) return;
    setEditError("");
    setSavedMessage("");
    setReviewActionLoading(blockId);
    try {
      const params = new URLSearchParams({ targetLanguage, style, contextMode });
      // Obtain a fresh content version. The backend independently checks it
      // and uses the shared translation lock before clearing protection.
      const previewResponse = await fetch(`/api/manual-translations/${blockId}?${params}`);
      if (!previewResponse.ok) throw new Error(await readError(previewResponse));
      const preview: ManualEditPreview = await previewResponse.json();
      const releaseResponse = await fetch(`/api/manual-review/${blockId}/release`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings, expectedVersion: preview.version }),
      });
      if (!releaseResponse.ok) throw new Error(await readError(releaseResponse));
      setBookReview(null);
      setReloadKey((value) => value + 1);
      setSavedMessage(
        `Protection released for passage ${blockId}. Your correction remains saved.`
      );
    } catch (caught) {
      setEditError(caught instanceof Error ? caught.message : "Could not release protection");
    } finally {
      setReviewActionLoading(null);
    }
  }

  // Keep one stable row for every source block. Never infer completion
  // from a missing or whitespace-only saved translation.
  const reviewBlocks = blocks.filter((block) => block.text.trim().length > 0);
  const total = reviewBlocks.length;
  const translatedCount = reviewBlocks.filter((block) =>
    hasTranslation(translations[block.databaseId])
  ).length;
  const missingCount = total - translatedCount;
  const percent = total === 0 ? 100 : Math.round((translatedCount / total) * 100);

  const protectedBlockIds = new Set(
    (review?.blocks ?? []).filter((block) => block.isManualEdit)
      .map((block) => block.blockId)
  );
  const query = search.trim().toLocaleLowerCase();
  const visibleBlocks = reviewBlocks.filter((block) => {
    const translated = hasTranslation(translations[block.databaseId]);
    if (filter === "translated" && !translated) return false;
    if (filter === "missing" && translated) return false;
    if (filter === "manual" && !protectedBlockIds.has(block.databaseId)) return false;
    if (!query) return true;

    return (
      block.text.toLocaleLowerCase().includes(query) ||
      (translations[block.databaseId] ?? "").toLocaleLowerCase().includes(query)
    );
  });

  // If filters remove the currently focused block, show the first match.
  const foundIndex = visibleBlocks.findIndex(
    (block) => block.databaseId === focusedBlockId
  );
  const focusIndex = foundIndex >= 0 ? foundIndex : 0;
  const focusedBlock = visibleBlocks[focusIndex];

  function showFocused(blockId: number) {
    setFocusedBlockId(blockId);
    setMode("focus");
  }

  function renderPassage(block: ContentBlock, position: number, focusAction: boolean) {
    const translated = translations[block.databaseId];
    const complete = hasTranslation(translated);
    const protectedEdit = protectedBlockIds.has(block.databaseId);
    const blockNumber = reviewBlocks.findIndex(
      (item) => item.databaseId === block.databaseId
    ) + 1;

    return (
      <article className="review-reader__passage" key={block.databaseId}>
        <header className="review-reader__passage-head">
          <span>Passage {blockNumber} of {total}</span>
          <span className={complete ? "review-reader__status review-reader__status--ready" : "review-reader__status review-reader__status--missing"}>
            {complete ? "Translated" : "Needs translation"}
          </span>
          {protectedEdit && (
            <span className="review-reader__status review-reader__status--manual">
              Manually corrected · protected
            </span>
          )}
          {focusAction && (
            <button type="button" onClick={() => showFocused(block.databaseId)}>
              Focus on passage
            </button>
          )}
          {complete && (
            <button type="button" disabled={editLoading || editSaving || reviewActionLoading !== null}
              onClick={() => void beginEdit(block.databaseId)}>
              Edit translation
            </button>
          )}
          {protectedEdit && (
            <button type="button"
              disabled={editLoading || editSaving || editingBlockId !== null || reviewActionLoading !== null}
              onClick={() => void releaseProtection(block.databaseId)}>
              {reviewActionLoading === block.databaseId ? "Releasing…" : "Release protection"}
            </button>
          )}
        </header>

        <div className="review-reader__comparison">
          <div className="review-reader__source">
            <p className="review-reader__column-label">Original</p>
            {block.type === "heading" ? (
              <h4>{block.text}</h4>
            ) : (
              <p className="review-reader__text">{block.text}</p>
            )}
          </div>
          <div className="review-reader__target">
            <p className="review-reader__column-label">{targetLanguage} translation</p>
            {complete ? (
              block.type === "heading" ? (
                <h4>{translated}</h4>
              ) : (
                <p className="review-reader__text">{translated}</p>
              )
            ) : (
              <p className="review-reader__placeholder">No saved translation yet.</p>
            )}
            {editingBlockId === block.databaseId && (
              <form className="review-reader__editor" onSubmit={(event) => {
                event.preventDefault();
                void saveEdit(block.databaseId);
              }}>
                <h4>Manual correction</h4>
                <p className="review-reader__hint">
                  Edit the text sections below. Formatting, links and images stay locked.
                  A passage with italics or links may have several text sections.
                </p>
                {editParts.map((part) => (
                  <label key={part.index}>
                    Text section {part.index + 1} of {editParts.length}
                    <textarea
                      rows={Math.min(8, Math.max(2, Math.ceil(part.text.length / 65)))}
                      value={part.text}
                      onChange={(event) => {
                        const text = event.target.value;
                        setEditParts((old) => old.map((item) =>
                          item.index === part.index ? { ...item, text } : item
                        ));
                      }}
                      required
                      maxLength={10000}
                    />
                  </label>
                ))}
                {editError && <p role="alert" className="review-reader__error">{editError}</p>}
                <div className="review-reader__edit-actions">
                  <button type="submit" disabled={editSaving || editParts.every(
                    (part, i) => part.text === originalEditParts[i]?.text
                  )}>
                    {editSaving ? "Saving…" : "Save correction"}
                  </button>
                  <button type="button" disabled={editSaving} onClick={closeEditor}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
        {position >= 0 && <span className="review-reader__visually-hidden">Review item {position + 1}</span>}
      </article>
    );
  }

  return (
    <section className="review-reader" aria-label={`Translation review: ${chapterTitle}`}>
      <div className="review-reader__heading">
        <div>
          <h2>Translation review</h2>
          <p className="review-reader__subheading">{chapterTitle} · {targetLanguage} · {style}</p>
        </div>
        <p className="review-reader__summary" aria-live="polite">
          {translatedCount} of {total} passages translated · {missingCount} remaining
        </p>
      </div>

      {savedMessage && <p role="status">{savedMessage}</p>}
      {editError && editingBlockId === null && <p role="alert" className="review-reader__error">{editError}</p>}
      {editLoading && <p role="status">Opening editor…</p>}
      {reviewActionLoading !== null && <p role="status">Updating protection…</p>}
      {loading && <p role="status">Loading saved translations…</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && (
        <>
          {review && (
            <p className="review-reader__review-summary">
              {review.manuallyCorrected} manually corrected and protected in this chapter.
              {review.missingXhtml > 0 &&
                ` ${review.missingXhtml} passages contain text but lack exportable XHTML.`}
            </p>
          )}
          <div className="review-reader__book-audit">
            <button type="button" onClick={() => void loadBookReview()} disabled={bookReviewLoading}>
              {bookReviewLoading ? "Checking…" : "Check book review and export completeness"}
            </button>
            {bookReview && (
              <div role="status" className="review-reader__book-summary">
                <strong>{bookReview.translated} of {bookReview.total} passages have saved XHTML.</strong>
                <p>{bookReview.manuallyCorrected} protected corrections · {bookReview.missing} incomplete passages.</p>
                <p>{bookReview.acknowledgedQualityIssues} previously acknowledged quality issues for these settings.</p>
                <p>{bookReview.translationComplete
                  ? "Saved translations are complete. Run the existing quality checks and EPUB export validation before relying on the book."
                  : "Complete the missing translations before exporting."}</p>
              </div>
            )}
          </div>
          <progress
            className="review-reader__progress"
            value={translatedCount}
            max={total || 1}
            aria-label={`Chapter translation progress: ${percent}%`}
          />

          <div className="review-reader__toolbar">
            <label>
              Find passage
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setFocusedBlockId(null);
                }}
                placeholder="Search either language"
              />
            </label>

            <label>
              Show passages
              <select
                value={filter}
                onChange={(event) => {
                  setFilter(event.target.value as ReviewFilter);
                  setFocusedBlockId(null);
                }}
              >
                <option value="all">All</option>
                <option value="translated">Translated only</option>
                <option value="missing">Needs translation</option>
                <option value="manual">Manually corrected</option>
              </select>
            </label>

            <div className="review-reader__mode" role="group" aria-label="Review view">
              <button
                type="button"
                aria-pressed={mode === "all"}
                onClick={() => setMode("all")}
              >
                All passages
              </button>
              <button
                type="button"
                aria-pressed={mode === "focus"}
                onClick={() => setMode("focus")}
              >
                Focused view
              </button>
            </div>
          </div>

          <p className="review-reader__result-count" role="status">
            Showing {visibleBlocks.length} of {total} passages
          </p>

          {visibleBlocks.length === 0 ? (
            <p className="review-reader__empty">
              {total === 0
                ? "This chapter contains no reviewable text blocks."
                : "No passages match the current filter or search."}
            </p>
          ) : mode === "focus" && focusedBlock ? (
            <>
              <div className="review-reader__navigation" aria-label="Passage navigation">
                <button
                  type="button"
                  disabled={focusIndex === 0}
                  onClick={() => setFocusedBlockId(visibleBlocks[focusIndex - 1].databaseId)}
                >
                  Previous passage
                </button>
                <span aria-live="polite">Match {focusIndex + 1} of {visibleBlocks.length}</span>
                <button
                  type="button"
                  disabled={focusIndex === visibleBlocks.length - 1}
                  onClick={() => setFocusedBlockId(visibleBlocks[focusIndex + 1].databaseId)}
                >
                  Next passage
                </button>
              </div>
              {renderPassage(focusedBlock, focusIndex, false)}
            </>
          ) : (
            <div className="review-reader__passages">
              {visibleBlocks.map((block, index) => renderPassage(block, index, true))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
