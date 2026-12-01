# Development and Testing

## Running locally

From the project root, use two terminal windows:

**Terminal A — API**

```bash
cd server
npm install
cp .env.example .env   # only on initial setup
# Set OPENAI_API_KEY in .env
npm run dev
```

**Terminal B — frontend**

```bash
cd client
npm install
npm run dev
```

Run the backend **from `server/`**. Its SQLite path is resolved relative to the process's working directory.

## Builds

```bash
cd server
npm run build
```

```bash
cd client
npm run build
```

`server/package.json` also defines `npm start` for `node dist/server.js` after building. The frontend uses `npm run preview` to preview a built Vite bundle. The existing Vite proxy configuration is for **development**; publishing a production frontend requires an API routing and security plan.

## Automated tests

```bash
# Backend: from server/
npm test
```

```bash
# Frontend: from client/
node --experimental-strip-types --test tests/*.test.ts
npx tsc --project tests/tsconfig.json --noEmit
```

If the root release scripts are installed locally:

```bash
# From repository root
node scripts/run-regression.mjs
node scripts/run-regression.mjs --full
```

Optional end-to-end scripts (if present) use `scripts/e2e/run-e2e.mjs`. `--prepare` imports a disposable test book, `--status` reads saved progress, and `--finish` verifies the completed workflow. **Actual translation through the UI uses your OpenAI API key and can incur provider charges.**

## EPUB validation

Use the official [EPUBCheck](https://github.com/w3c/epubcheck) on an exported file:

```bash
epubcheck '/absolute/path/to/translated-book.epub'
```

If `server/scripts/check-epub-compatibility.mjs` and fixtures are installed:

```bash
cd server
node scripts/check-epub-compatibility.mjs
```

EPUBCheck validates EPUB rules, not translation correctness or visual display. Manually test navigation, footnotes, fonts, tables, captions and images in at least one reader.

## SQLite: backup and reset

The local database is normally `server/data/book-translator.sqlite`; the Git repository should **ignore** this file and its `-wal`/`-shm` companions.

To back up a test database without a database-lock race:

1. Stop the backend with Ctrl+C.
2. From the project root, make a backup of the database and accompanying files:

```bash
mkdir -p ../book-translator-db-backup
cp -p server/data/book-translator.sqlite* ../book-translator-db-backup/
```

To check integrity:

```bash
sqlite3 server/data/book-translator.sqlite 'PRAGMA integrity_check;'
```

A result of `ok` is expected. If it reports corruption, **stop writing and preserve the current files** before choosing recovery or reset; see [Troubleshooting](TROUBLESHOOTING.md).

### Intentional reset of disposable test data

**Destructive: deletes all local imported books and translations.** With the backend stopped, from the project root:

```bash
rm -f server/data/book-translator.sqlite \
      server/data/book-translator.sqlite-wal \
      server/data/book-translator.sqlite-shm
```

Start the backend again from `server/`; its initialization creates a fresh schema. Do not use this on data you wish to keep.

## Source control safeguards

- Keep `server/.env`, `server/data/*.sqlite*`, generated EPUBs and `release-reports/` out of Git.
- Check `git status` before committing; avoid `git add .` when test data or database files are present.
- Do not use `git reset --hard` or `git clean -fd` without safeguarding uncommitted work.
- A rollback restores tracked code, **not necessarily** the expected state of an untracked local database.
- When changing SQL schema, add an idempotent migration and a regression test.

## Documentation upkeep

Update `README.md` and the relevant `docs/` page when UI controls, API endpoints, setup commands, or supported formats change. Verify that screenshots contain no private book titles, full copyrighted passages, API keys, or local account identifiers.
