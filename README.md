# Book Translator

A personal-use web application for translating **EPUB books** with the OpenAI API while retaining the source book's structure. Import an EPUB, translate an entire book or selected passages, compare original and translated text, make manual corrections, and export a translated EPUB.

Built with **React, TypeScript, Vite, Node.js, Express, and SQLite**.

> **Project status:** Release candidate. Final reader testing and the v1.0 release are tracked separately. This is a local development application, not a hosted service.

## Features

- **EPUB import and library:** Extract chapters and text blocks; keep the original EPUB for export.
- **Flexible translation:** Translate individual passages, chapter batches, or complete books. Choose _Literary_ or _Faithful_ style, with or without previous-chapter context.
- **Six target languages:** English, French, Spanish, German, Italian, and Japanese.
- **Terminology management:** Add book-specific glossary entries for names, places, and recurring terms; review terminology consistency.
- **Persistent translation jobs:** Track progress by chapter, pause and resume jobs, and retain completed translations across restarts.
- **Side-by-side review:** Compare original and translated passages, search and filter, and edit the translated text.
- **Protected manual corrections:** Preserve manually edited translations when automatic retranslation is attempted; deliberately release protection when appropriate.
- **Quality review and export checks:** Inspect warnings, validate EPUB integrity, and confirm translation readiness before exporting.
- **Resilient EPUB export:** Handles UTF-8 Byte Order Marks (BOM) in OPF package files to improve compatibility with existing EPUB books.
- **Optional XHTML validation override:** Recover completed translations when XHTML syntax validation fails, while retaining critical archive and reference integrity checks.
- **EPUB fidelity checks:** Preserve XHTML formatting, images, internal links, navigation, notes, and metadata where supported; validate the final EPUB with EPUBCheck.
- **Responsive workspace:** Library, Translate, Review, Quality, and Export views with keyboard and smaller-screen support.
- **Automatic legacy hyperlink repair:** Detects and repairs broken Word document hyperlinks inherited from original EPUBs when a unique destination anchor can be identified. Ambiguous references remain unresolved, and existing integrity checks are preserved.

Some EPUBs use unusual markup or structures. Always inspect the output in an EPUB reader; automated validation does not guarantee literary or visual quality.

## Quick start

### Requirements

- Node.js and npm (use a current supported Node LTS version compatible with Vite 8 and the project's dependencies).
- An OpenAI API key for **actual translations**.
- macOS, Linux, or Windows with a development terminal. Commands below use a Unix-like shell; Windows PowerShell paths differ.

### 1. Get the project

```bash
git clone https://github.com/LukeJordanDavies/book-translator.git
cd book-translator
```

### 2. Start the API (Terminal 1)

```bash
cd server
npm install
cp .env.example .env
```

Edit `server/.env` and provide your own key:

```dotenv
OPENAI_API_KEY=your-api-key-here
```

Then start the backend:

```bash
npm run dev
```

The Express API runs at **http://localhost:3001**. Check it with:

```bash
curl http://localhost:3001/api/health
```

The server creates a local SQLite database in `server/data/` when first started from the `server` directory.

### 3. Start the frontend (Terminal 2)

From the repository root:

```bash
cd client
npm install
npm run dev
```

Open the local URL displayed by Vite (normally **http://localhost:5173**). The Vite development server forwards `/api` calls to `localhost:3001`.

### 4. Translate a book

1. Open **Library** and upload a `.epub` file (current upload limit: **15 MB**).
2. Select the book and choose a target language, style, and context handling.
3. Optionally add glossary terms for recurring names and places.
4. Start a whole-book job or translate smaller selections; monitor progress in **Translate**.
5. In **Review**, compare original and translated passages and save corrections as needed.
6. In **Quality**, inspect warnings; then use **Export** to check readiness and download the translated `.epub`.
7. Open the result in an EPUB reader and run [EPUBCheck](https://github.com/w3c/epubcheck).

See [User Guide](docs/USER_GUIDE.md) for details.

## EPUB export and recovery

The application performs several validation checks before
exporting a translated EPUB:

- Translation completeness.
- XHTML syntax validation.
- EPUB package and metadata validation.
- Resource and reference integrity.
- Footnote, image and navigation integrity.

If XHTML validation prevents a completed book from being
exported, the **Download EPUB anyway** option allows XHTML
syntax errors to be treated as warnings.

Override exports use an `-unverified.epub` filename suffix
to distinguish them from fully validated exports.

Critical archive, metadata and reference integrity errors
remain blocking errors.

Export recovery uses translations already saved in the
local database and does not require additional OpenAI API
requests.

Unverified EPUB files should be inspected in an EPUB reader
or editor, such as Calibre, before use.

## Translation settings

| Setting         | Options                                             | Meaning                                                                    |
| --------------- | --------------------------------------------------- | -------------------------------------------------------------------------- |
| Target language | English, French, Spanish, German, Italian, Japanese | Output language                                                            |
| Style           | Literary, Faithful                                  | Prioritise natural literary prose or closer adherence to source phrasing   |
| Context         | Previous chapters, None                             | Include earlier narrative context, or translate without additional context |

Translations are saved separately for each passage and combination of language, style, and context mode.

## Testing

The backend and frontend have independent test commands:

```bash
# From server/
npm run build
npm test
```

```bash
# From client/
npm run build
node --experimental-strip-types --test tests/*.test.ts
npx tsc --project tests/tsconfig.json --noEmit
```

If you have the optional release-runner scripts installed in `scripts/`, you can also run from the repository root:

```bash
node scripts/run-regression.mjs --full
```

The full mode includes EPUBCheck of the compatibility fixtures when configured. For manual EPUB inspection, use [EPUBCheck](https://github.com/w3c/epubcheck) and at least one reader (such as Apple Books, Thorium Reader, or calibre).

Details: [Development & Testing](docs/DEVELOPMENT.md) · [Release Checklist](docs/RELEASE_CHECKLIST.md).

## Architecture

```text
React / Vite (client/)
       │  /api via development proxy
       ▼
Express / TypeScript (server/)
       ├── EPUB extraction, XHTML and formatting validation
       ├── Translation worker ──► OpenAI API
       ├── SQLite (books, chapters, translations, glossary, jobs, review)
       └── EPUB export and integrity checks
```

Read the [Architecture & API guide](docs/ARCHITECTURE.md) to explore the codebase.

## Data, security and limitations

- **EPUB only:** PDF, DOCX, and OCR are not supported import formats.
- **Local storage:** Uploaded EPUB data and saved translations are stored in the local SQLite database. Keep `server/data/`, `.env`, and exported copies out of source control.
- **Cloud translation:** Translation passages and relevant context are sent to the OpenAI API. An internet connection and an API key are required for translation. The app is **not** an offline translator.
- **API usage:** Live translation requests can incur charges under your OpenAI account; the project does not provide built-in usage/cost tracking.
- **Local development:** The API does not implement account authentication or user isolation. Do not expose it publicly without a separate security review.
- **Output review:** Formatting and references are validated, but translation quality, all accessibility details (including automatic translation of image alt text), and compatibility across every reader are not guaranteed.
- **Rights:** Only upload and process books you are entitled to use. Check applicable copyright and provider terms before sharing translated books.

## Project documentation

| Document                                       | Contents                                           |
| ---------------------------------------------- | -------------------------------------------------- |
| [User Guide](docs/USER_GUIDE.md)               | Translating, reviewing, and exporting a book       |
| [Architecture & API](docs/ARCHITECTURE.md)     | Components, database, API endpoints, and data flow |
| [Development & Testing](docs/DEVELOPMENT.md)   | Builds, tests, EPUBCheck, backup workflow          |
| [Troubleshooting](docs/TROUBLESHOOTING.md)     | Common errors and safe recovery steps              |
| [Screenshots](docs/SCREENSHOTS.md)             | How to capture non-sensitive project screenshots   |
| [Release Checklist](docs/RELEASE_CHECKLIST.md) | Checks to complete before tagging v1.0             |

## License

No repository-level license is documented here. Check or add a `LICENSE` file before inviting reuse or redistribution; the `server/package.json` license field alone does not license the whole project.
