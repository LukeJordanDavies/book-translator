import { useEffect, useRef, useState } from "react";
import BookUploader from "./components/BookUploader";
import BookLibrary from "./components/BookLibrary";
import TranslationSettings from "./components/TranslationSettings";
import ParagraphTranslator from "./components/ParagraphTranslator";
import ChapterTranslator from "./components/ChapterTranslator";
import ChapterReader from "./components/ChapterReader";
import EpubExporter from "./components/EpubExporter";
import FullBookTranslator from "./components/FullBookTranslator";
import TranslationJobStatusBar from "./components/TranslationJobStatusBar";
import RecoveryNotice from "./components/RecoveryNotice";
import { apiErrorFromResponse } from "./errors/recoveryGuidance";
import GlossaryEditor from "./components/GlossaryEditor";
import GlossaryRetranslation from "./components/GlossaryRetranslation";
import TranslationQualityReport from "./components/TranslationQualityReport";
import ExportReadinessGate from "./components/ExportReadinessGate";
import type { TranslationOptions } from "./components/TranslationSettings";
import {
  WORKSPACE_VIEWS,
  adjacentChapterIndex,
  chapterPositionLabel,
  initialChapterIndex,
  isValidChapterIndex,
  resolveView,
} from "./navigation/workspaceNavigation";
import type { WorkspaceView } from "./navigation/workspaceNavigation";
import {
  describeChapterSelection,
  shouldFocusWorkspaceHeading,
  workspaceHeadingId,
} from "./accessibility/workspaceAccessibility";
import "./AppNavigation.css";
import "./AccessibilityPolish.css";

interface ContentBlock {
  id: string;
  databaseId: number;
  type: "heading" | "paragraph";
  tagName: string;
  text: string;
  html: string;
  sourcePath: string;
  elementPath: string;
}

interface Chapter {
  id: string;
  title: string;
  blocks: ContentBlock[];
}

interface Book {
  id: number;
  title: string;
  author: string;
  chapters: Chapter[];
}

type ParagraphSelection = { blockId: number; text: string } | null;

function App() {
  const [libraryRefreshKey, setLibraryRefreshKey] = useState(0);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [selectedChapter, setSelectedChapter] = useState<number | null>(null);
  const [requestedView, setRequestedView] = useState<WorkspaceView>("library");
  const [loadingBook, setLoadingBook] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [failedBookId, setFailedBookId] = useState<number | null>(null);
  const [translationSettings, setTranslationSettings] =
    useState<TranslationOptions>({
      targetLanguage: "French",
      style: "literary",
      contextMode: "previous",
    });
  const [paragraphToTranslate, setParagraphToTranslate] =
    useState<ParagraphSelection>(null);
  const [translationRefreshKey, setTranslationRefreshKey] = useState(0);
  const bookRequestRef = useRef(0);
  const workspaceContentRef = useRef<HTMLDivElement | null>(null);
  const previousViewRef = useRef<WorkspaceView | null>(null);

  const view = resolveView(requestedView, selectedBook !== null);
  const chapters = selectedBook?.chapters ?? [];
  const activeChapter =
    isValidChapterIndex(selectedChapter, chapters.length)
      ? chapters[selectedChapter]
      : null;
  const previousChapter = adjacentChapterIndex(
    selectedChapter,
    chapters.length,
    -1,
  );
  const nextChapter = adjacentChapterIndex(
    selectedChapter,
    chapters.length,
    1,
  );
  const settingsKey = `${translationSettings.targetLanguage}-${translationSettings.style}-${translationSettings.contextMode}`;

  // Announce a change of workspace view by moving focus to its heading.
  // Do not move focus on the first render or during routine job-status polling.
  useEffect(() => {
    if (shouldFocusWorkspaceHeading(previousViewRef.current, view)) {
      const heading = workspaceContentRef.current?.querySelector<HTMLElement>(
        `#${workspaceHeadingId(view)}`,
      );
      heading?.focus();
    }
    previousViewRef.current = view;
  }, [view]);

  function handleBookUploaded() {
    setLibraryRefreshKey((previous) => previous + 1);
  }

  function handleBookDeleted(bookId: number) {
    if (selectedBook?.id === bookId) {
      bookRequestRef.current += 1;
      setSelectedBook(null);
      setSelectedChapter(null);
      setParagraphToTranslate(null);
      setRequestedView("library");
      setLoadingBook(false);
    }
  }

  async function handleSelectBook(bookId: number) {
    const requestId = ++bookRequestRef.current;
    setLoadingBook(true);
    setError(null);
    setFailedBookId(null);

    try {
      const response = await fetch(`/api/books/${bookId}`);
      if (!response.ok) {
        throw await apiErrorFromResponse(response);
      }
      const book: Book = await response.json();
      if (requestId !== bookRequestRef.current) return;
      if (!Array.isArray(book.chapters)) {
        throw new Error("The book contains an invalid chapter list.");
      }
      setSelectedBook(book);
      setFailedBookId(null);
      setSelectedChapter(initialChapterIndex(book.chapters.length));
      setParagraphToTranslate(null);
      setTranslationRefreshKey((previous) => previous + 1);
      setRequestedView("translate");
    } catch (caught) {
      if (requestId !== bookRequestRef.current) return;
      setError(caught);
      setFailedBookId(bookId);
    } finally {
      if (requestId === bookRequestRef.current) setLoadingBook(false);
    }
  }

  function changeChapter(index: number) {
    if (!isValidChapterIndex(index, chapters.length)) return;
    setSelectedChapter(index);
    setParagraphToTranslate(null);
  }

  function onTranslationsChanged() {
    setTranslationRefreshKey((previous) => previous + 1);
  }

  return (
    <main className="app-shell" id="main-content">
      <a className="app-skip-link" href="#workspace-content">
        Skip to workspace content
      </a>
      <header className="app-header">
        <div className="app-brand">
          <span className="app-brand-mark" aria-hidden="true">BT</span>
          <div>
            <h1>Book Translator</h1>
            <p>Translate, review and export EPUB books</p>
          </div>
        </div>
        {selectedBook && (
          <div className="app-current-book">
            <span className="app-current-book-label">Selected book</span>
            <strong title={selectedBook.title}>{selectedBook.title}</strong>
            <button
              type="button"
              className="app-text-button"
              onClick={() => setRequestedView("library")}
            >
              Change book
            </button>
          </div>
        )}
      </header>

      <nav className="app-navigation" aria-label="Main navigation">
        {WORKSPACE_VIEWS.map((item) => (
          <button
            type="button"
            key={item.id}
            className={`app-nav-button${view === item.id ? " is-current" : ""}`}
            aria-current={view === item.id ? "page" : undefined}
            disabled={item.id !== "library" && !selectedBook}
            onClick={() => setRequestedView(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="app-content" id="workspace-content" ref={workspaceContentRef} tabIndex={-1}>
        {selectedBook && (
          <p className="app-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
            {describeChapterSelection(activeChapter?.title ?? null, selectedChapter, chapters.length)}
          </p>
        )}
        {loadingBook && <p role="status" className="app-notice">Opening book…</p>}
        {error !== null && (
          <RecoveryNotice
            error={error}
            context="book"
            onRetry={failedBookId !== null && !loadingBook
              ? () => { void handleSelectBook(failedBookId); }
              : undefined}
            onDismiss={() => { setError(null); setFailedBookId(null); }}
          />
        )}

        {selectedBook && (
          <TranslationJobStatusBar
            key={`${selectedBook.id}-${settingsKey}`}
            bookId={selectedBook.id}
            settings={translationSettings}
            onOpenTranslate={() => setRequestedView("translate")}
            onOpenReview={() => setRequestedView("review")}
          />
        )}

        {view === "library" && (
          <section className="app-view" aria-labelledby={workspaceHeadingId("library")}>
            <div className="app-view-heading">
              <h2 id={workspaceHeadingId("library")} tabIndex={-1}>Your library</h2>
              <p>Upload an EPUB or select an existing book to continue translating.</p>
            </div>
            <BookUploader onBookUploaded={handleBookUploaded} />
            <BookLibrary
              onSelectBook={(bookId) => void handleSelectBook(bookId)}
              onBookDeleted={handleBookDeleted}
              refreshKey={libraryRefreshKey}
            />
          </section>
        )}

        {selectedBook && (
          <div hidden={view === "library"}>
            <div className="app-book-overview">
              <div>
                <span className="app-eyebrow">Current project</span>
                <h2>{selectedBook.title}</h2>
                <p>
                  {selectedBook.author || "Unknown author"} · {chapters.length} {chapters.length === 1 ? "section" : "sections"}
                </p>
              </div>
              <div className="app-book-settings">
                <span>{translationSettings.targetLanguage}</span>
                <span>{translationSettings.style}</span>
                <span>{translationSettings.contextMode} context</span>
              </div>
            </div>

            {(view === "translate" || view === "review") && (
              <div className="app-chapter-navigation" role="group" aria-label="Choose a chapter">
                <div className="app-chapter-picker">
                  <label htmlFor="app-chapter-select">Chapter or section</label>
                  {chapters.length > 0 ? (
                    <select
                      id="app-chapter-select"
                      value={selectedChapter ?? ""}
                      onChange={(event) => changeChapter(Number(event.target.value))}
                    >
                      {chapters.map((chapter, index) => (
                        <option key={`${chapter.id}-${index}`} value={index}>
                          {index + 1}. {chapter.title}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p>No readable sections were found in this book.</p>
                  )}
                </div>
                <div className="app-chapter-actions">
                  <span className="app-chapter-position">
                    {chapterPositionLabel(selectedChapter, chapters.length)}
                  </span>
                  <button
                    type="button"
                    disabled={previousChapter === null}
                    onClick={() => {
                      if (previousChapter !== null) changeChapter(previousChapter);
                    }}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={nextChapter === null}
                    onClick={() => {
                      if (nextChapter !== null) changeChapter(nextChapter);
                    }}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}

            {(
              <section className="app-view" aria-labelledby={workspaceHeadingId("translate")} hidden={view !== "translate"}>
                <div className="app-view-heading">
                  <h2 id={workspaceHeadingId("translate")} tabIndex={-1}>Translate</h2>
                  <p>Choose your language and style, then translate the whole book or a section.</p>
                </div>
                <TranslationSettings
                  settings={translationSettings}
                  onChange={setTranslationSettings}
                />
                <FullBookTranslator
                  key={`${selectedBook.id}-${settingsKey}`}
                  bookId={selectedBook.id}
                  settings={translationSettings}
                  onBatchCompleted={onTranslationsChanged}
                />
                {activeChapter && (
                  <div className="app-tool-section">
                    <h3>Translate selected section</h3>
                    <p className="app-muted">{activeChapter.title}</p>
                    <ChapterTranslator
                      key={`${selectedBook.id}-${activeChapter.id}-${settingsKey}`}
                      bookId={selectedBook.id}
                      chapterId={activeChapter.id}
                      settings={translationSettings}
                      onBatchCompleted={onTranslationsChanged}
                    />
                    <details className="app-disclosure">
                      <summary>Show original text and individual paragraph tools</summary>
                      <article className="app-original-text">
                        <h3>{activeChapter.title}</h3>
                        {activeChapter.blocks.map((block) => (
                          <div key={block.id} className="app-original-block">
                            {block.type === "heading" ? (
                              <h4>{block.text}</h4>
                            ) : (
                              <p>{block.text}</p>
                            )}
                            {block.type === "paragraph" && (
                              <button
                                type="button"
                                onClick={() => setParagraphToTranslate({
                                  blockId: block.databaseId,
                                  text: block.text,
                                })}
                              >
                                Select for translation
                              </button>
                            )}
                          </div>
                        ))}
                      </article>
                      {paragraphToTranslate && (
                        <ParagraphTranslator
                          key={`${paragraphToTranslate.blockId}-${settingsKey}`}
                          blockId={paragraphToTranslate.blockId}
                          text={paragraphToTranslate.text}
                          settings={translationSettings}
                        />
                      )}
                    </details>
                  </div>
                )}
                <details className="app-disclosure">
                  <summary>Glossary and terminology tools</summary>
                  <GlossaryEditor
                    key={`${selectedBook.id}-${translationSettings.targetLanguage}`}
                    bookId={selectedBook.id}
                    targetLanguage={translationSettings.targetLanguage}
                  />
                  <GlossaryRetranslation
                    key={`${selectedBook.id}-${settingsKey}`}
                    bookId={selectedBook.id}
                    settings={translationSettings}
                    onTranslationsChanged={onTranslationsChanged}
                  />
                </details>
              </section>
            )}

            {(
              <section className="app-view" aria-labelledby={workspaceHeadingId("review")} hidden={view !== "review"}>
                <div className="app-view-heading">
                  <h2 id={workspaceHeadingId("review")} tabIndex={-1}>Review translations</h2>
                  <p>Read the original and translation side by side, and make protected manual corrections.</p>
                </div>
                {activeChapter ? (
                  <ChapterReader
                    key={`${selectedBook.id}-${activeChapter.id}-${settingsKey}`}
                    bookId={selectedBook.id}
                    chapterId={activeChapter.id}
                    chapterTitle={activeChapter.title}
                    blocks={activeChapter.blocks}
                    settings={translationSettings}
                    refreshKey={translationRefreshKey}
                  />
                ) : (
                  <p>No section is available to review.</p>
                )}
                <div className="app-next-action">
                  <p>Finished checking the wording?</p>
                  <button type="button" onClick={() => setRequestedView("quality")}>
                    Check quality warnings
                  </button>
                </div>
              </section>
            )}

            {view === "quality" && (
              <section className="app-view" aria-labelledby={workspaceHeadingId("quality")}>
                <div className="app-view-heading">
                  <h2 id={workspaceHeadingId("quality")} tabIndex={-1}>Quality checks</h2>
                  <p>Review outstanding quality warnings before you export.</p>
                </div>
                <TranslationQualityReport
                  key={`${selectedBook.id}-${settingsKey}`}
                  bookId={selectedBook.id}
                  settings={translationSettings}
                  refreshKey={translationRefreshKey}
                />
                <div className="app-next-action">
                  <button type="button" onClick={() => setRequestedView("export")}>
                    Continue to export
                  </button>
                </div>
              </section>
            )}

            {view === "export" && (
              <section className="app-view" aria-labelledby={workspaceHeadingId("export")}>
                <div className="app-view-heading">
                  <h2 id={workspaceHeadingId("export")} tabIndex={-1}>Export EPUB</h2>
                  <p>Confirm readiness, then download the translated book.</p>
                </div>
                <ExportReadinessGate
                  key={`${selectedBook.id}-${settingsKey}`}
                  bookId={selectedBook.id}
                  settings={translationSettings}
                  refreshKey={translationRefreshKey}
                >
                  <EpubExporter
                    bookId={selectedBook.id}
                    settings={translationSettings}
                  />
                </ExportReadinessGate>
              </section>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

export default App;
