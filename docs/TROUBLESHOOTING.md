# Troubleshooting

Most issues can be diagnosed by checking the backend terminal, the browser's network panel, and the files affected. **Do not reset Git or delete the SQLite database as a first response.**

## Frontend says the API is unavailable / requests fail

- Ensure the backend is running from `server/` with `npm run dev` and reports port `3001`.
- Check `curl http://localhost:3001/api/health`.
- Ensure Vite is running from `client/` and that `/api` is forwarded to port 3001 by `client/vite.config.ts`.
- Refresh the progress status before repeating a Start or Resume action. A dropped connection doesn't establish that the job stopped.

## OpenAI API key or provider error

- Confirm `server/.env` exists and contains `OPENAI_API_KEY=...`.
- Restart the backend after changing `.env`.
- Check the server error and OpenAI account status. Never paste your API key into an issue or commit it.
- A translation request sends text/context to the API; offline use is not supported.

## EPUB fails to import

- Only `.epub` files are accepted; the current upload limit is 15 MB.
- Try a small, known-valid EPUB and run EPUBCheck on the source file.
- EPUB packaging, malformed XHTML, and unusual constructs can cause import or translation validation failures.

## `Unsupported attribute: xmlns:epub`

An EPUB may place `xmlns:epub` on an inline node that is passed through the formatted-text validator. The namespace should normally be declared at the root `<html>` element. Fix the **test/source EPUB** if it was generated incorrectly; do not simply disable attribute validation.

## Export is blocked or EPUBCheck fails

- Confirm all blocks for the selected **language/style/context** have saved XHTML.
- Review Quality and Export readiness messages.
- Re-run export integrity checks. They detect missing resources, changed destinations and malformed XHTML.
- If EPUBCheck fails, inspect its file name and line number. A valid EPUB can still look different across readers.
- Do not manually alter translated XHTML in SQLite to bypass validation.

## Test runner passes but VS Code shows `node:test` types errors

Ensure Node types are installed in the **client** package:

```bash
cd client
npm install --save-dev @types/node
```

The `client/tests/tsconfig.json` should include `"types": ["node"]`. Then check:

```bash
npx tsc --project tests/tsconfig.json --noEmit
```

In VS Code, use **TypeScript: Go to Project Configuration** from a test file to confirm it sees the tests' config. Reload the window if necessary.

## `SqliteError: database disk image is malformed`

This means SQLite detected corruption, not necessarily that the Delete button is broken.

1. Stop the backend and preserve copies of the `.sqlite`, `-wal` and `-shm` files as a group.
2. Run `sqlite3 server/data/book-translator.sqlite 'PRAGMA integrity_check;'`.
3. If real books/translations matter, restore a tested backup or use SQLite's `.recover` into a **separate** file.
4. If the database contains **disposable test data only**, you may intentionally delete all three files while the server is stopped, then restart the backend to create a fresh schema. See [Development & Testing](DEVELOPMENT.md).

If you have just reset Git, check whether a database previously tracked by Git was restored while newer SQLite journal files remained. Keep local databases ignored by Git.

## Git rollback didn't update files in VS Code

Run `git log -1 --oneline` and `git status` from the repository root. `git reset --hard <hash>` restores **tracked** files; it does not delete untracked files or restore ignored files. Use `git clean -nd` to **preview** untracked files, and inspect them before deleting anything. VS Code **Developer: Reload Window** refreshes Explorer.

## A `git add` pathspec wasn't found

Check the path relative to the current directory (`pwd`) and list files (`ls`). If `INSTALLATION_GUIDE.md` lives in `docs/`, stage `docs/...`; if it isn't part of your project, don't stage it. A failed `git add` can leave nothing staged, so review `git status` before committing.

## Backing up data safely

SQLite runs in WAL mode. Stop the backend and copy companion files together, or use SQLite's backup API. Don't manually delete `-wal` while the server is running. Keep the original untouched until you've verified a replacement.
