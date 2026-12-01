# Architecture and API

## Technology stack

- **Frontend:** React 19, TypeScript, Vite 8 (`client/`).
- **Backend:** Node.js, Express 5, TypeScript (`server/`).
- **Persistence:** `better-sqlite3`, using a local SQLite database in `server/data/` when launched from `server/`.
- **EPUB processing:** JSZip, Cheerio, XML parsing/validation utilities.
- **Translation provider:** OpenAI API through the server-side `openai` package.

## End-to-end data flow

```text
EPUB upload (browser)
  → POST /api/books/upload (multer, .epub / 15 MB)
  → extractEpub() (ZIP + XHTML/OPF processing)
  → SQLite: books + book_files + chapters + content_blocks
  → Translation settings + glossary
  → Translation worker + OpenAI responses
  → XHTML formatting and output validation
  → SQLite: translations + book_translation_jobs
  → Side-by-side review and manual-edit protection
  → Quality warnings + export readiness
  → EPUB reconstruction + reference/structure checks
  → Download translated .epub
```

Vite's development proxy forwards `/api` requests to `http://localhost:3001`. The backend listens on port 3001, and `/api/health` returns a simple status response.

## Key directories and responsibilities

| Path | Responsibility |
|---|---|
| `client/src/App.tsx` | Workspace-level state for book, chapter, translation settings, and five views |
| `client/src/components/` | Upload, library, translation job, reader/editor, glossary, quality and export UI |
| `client/src/navigation/` | Workspace view and progress presentation helpers |
| `server/src/server.ts` | Express initialization and route mounting |
| `server/src/routes/` | HTTP request validation, response handling and API endpoints |
| `server/src/epub/` | EPUB extraction and XHTML block identification |
| `server/src/services/` | Translation, jobs, glossary, formatting, manual editing, export and integrity services |
| `server/src/database/` | Schema initialization and SQL repositories |
| `server/src/tests/` | Backend automated regression tests |
| `client/tests/` | Frontend presentation and navigation helper tests |

## Database model

Main tables include `books`, `book_files`, `chapters`, `content_blocks`, `translations`, `book_translation_jobs`, `translation_glossary`, and `translation_quality_reviews`.

A translated block is keyed by `block_id`, `target_language`, `style`, and `context_mode`. The translation stores `translated_text` for the reader and `translated_html` for EPUB reconstruction. `is_manual_edit` is an integer protection flag; manual corrections mark it as `1`, and normal automatic saves do not overwrite protected records.

The `book_files` table stores the original EPUB bytes. This helps the exporter preserve book resources rather than reconstructing an unrelated EPUB from plain text.

SQLite runs with foreign keys enabled and write-ahead logging (WAL). **The main `.sqlite` file and its `-wal`/`-shm` companions must be treated consistently.** Shut down the backend before copying or replacing a database unless using SQLite's own online backup mechanism.

## HTTP API reference

A concise map of implemented routes. URL parameters are positive integer IDs unless noted; detailed request schemas live in the route files. Most translation, quality and export requests require `settings` containing `targetLanguage`, `style`, and `contextMode`.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/health` | Check backend health |
| `GET` | `/api/books` | List imported books |
| `POST` | `/api/books/upload` | Upload an EPUB, multipart field `book` |
| `GET` | `/api/books/:id` | Retrieve a book and its chapters |
| `DELETE` | `/api/books/:id` | Delete a book and cascading records |
| `GET` | `/api/books/:bookId/glossary?targetLanguage=French` | List glossary entries |
| `POST` | `/api/books/:bookId/glossary` | Save a glossary entry |
| `POST` | `/api/translation-jobs` | Start or reuse a whole-book job |
| `GET` | `/api/translation-jobs/by-book/:bookId` | Read saved status/progress for supplied settings |
| `GET` | `/api/book-translation/:bookId/progress` | Read chapter and block progress |
| `GET` | `/api/manual-translations/:blockId` | Retrieve editable translation parts |
| `PUT` | `/api/manual-translations/:blockId` | Save an XHTML-safe manual edit |
| `GET` | `/api/manual-review/chapter/:bookId/:chapterId` | Review/protection status per chapter |
| `GET` | `/api/manual-review/book/:bookId` | Book-wide review summary |
| `POST` | `/api/manual-review/:blockId/release` | Explicitly release manual-edit protection |
| `GET` | `/api/translation-quality/:bookId` | Read quality warnings and reviewed status |
| `GET` | `/api/export-readiness/:bookId` | Read quality and completeness gating |
| `POST` | `/api/exports/validate` | Check book export completeness |
| `POST` | `/api/exports/reference-report` | Inspect EPUB integrity diagnostics |
| `POST` | `/api/exports/download` | Generate and return translated EPUB |

**Example (read-only):**

```bash
curl http://localhost:3001/api/health
```

**Example job status:**

```bash
curl 'http://localhost:3001/api/translation-jobs/by-book/1?targetLanguage=French&style=literary&contextMode=previous'
```

Replace `1` with an existing book ID. The returned job may be `null` when no job exists.

## Recovery and concurrency

Saved job progress is separate from current in-memory activity. On backend restart, interrupted running jobs are marked paused; already persisted translations remain available. The application has process-local guards to reduce overlapping operations on the same book/settings. This is intended for local development, not a distributed multi-worker deployment.

The exporter checks the stored XHTML and EPUB reference integrity. Quality warnings and EPUBCheck answer different questions: a book can pass technical validation while still needing human editing.

## Security boundaries

The backend holds the API key and calls the OpenAI API. The frontend never needs the key. The app does not provide authentication, accounts, or public-hosting protections; keep it on localhost or a trusted development environment.
