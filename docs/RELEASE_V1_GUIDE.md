# Milestone 17 — Step 5: Publish version 1.0.0

This checklist is for the **local** `book-translator` Git repository. None of the supplied release scripts writes project data, creates Git tags, pushes commits, or publishes a release. You explicitly control the final publication.

## A. Install the release kit

From the project root (typically `~/VSCodeProjects/book-translator`), copy:

- `CHANGELOG.md` to the repository root.
- `docs/RELEASE_NOTES_v1.0.0.md` and `docs/RELEASE_V1_GUIDE.md` to `docs/`.
- `scripts/release/` to `scripts/release/`.

Check that your Step 4 documentation, including `README.md` and `docs/RELEASE_CHECKLIST.md`, is present. The public GitHub repository may still show an older README if those changes have not been pushed.

## B. Align package versions

The backend package already identified itself as `1.0.0` when the package was prepared; the public frontend package identified itself as `0.0.0`. Confirm your own local files before editing.

```bash
cd client
npm version 1.0.0 --no-git-tag-version
cd ..
```

This updates the frontend `package.json` and, when present, `package-lock.json` without creating a Git tag. If the frontend already says `1.0.0`, skip the command. Confirm `server/package.json` says `1.0.0` too.

## C. Test the release-kit helpers

```bash
node --test scripts/release/tests/*.test.mjs
```

## D. Commit the release kit before preflight

Review first:

```bash
git status --short
```

Make sure only intended source and documentation changes are being staged. Then stage the release-kit files and frontend version:

```bash
git add CHANGELOG.md docs/RELEASE_NOTES_v1.0.0.md docs/RELEASE_V1_GUIDE.md scripts/release client/package.json
```

If `client/package-lock.json` exists and changed, also run:

```bash
git add client/package-lock.json
```

If Step 4's documentation was not yet committed, stage its `README.md`, `docs/` guides and `server/.env.example` separately, **only after reviewing them**.

```bash
git diff --cached --stat
git diff --cached --check
git commit -m "Prepare Book Translator v1.0.0 release"
```

Never use `git add .` just to stage the release if the Git index may contain private files.

## E. Run the preflight (read-only)

```bash
node scripts/release/check-release.mjs
```

The checker:

- Confirms the working tree is clean and the branch is `main`.
- Checks both package versions and the lockfile when applicable.
- Requires a non-placeholder README, changelog, release notes and prior release checklist.
- Rejects tracked `.env` files, databases, generated data and common private-key formats.
- Looks for obvious OpenAI-key patterns in **current tracked text files**, without displaying the matching value.
- Warns about historical `.env` or SQLite files: removing a file from Git tracking does *not* remove it from past commits.
- Checks whether the proposed `v1.0.0` tag already exists.

The preflight is not a complete secret scan or a substitute for checking Git history. Investigate any warnings before releasing. If an API key ever appeared in public commits, revoke/rotate it even if the file is now ignored.

## F. Run the existing complete regressions

Run from the repository root:

```bash
node scripts/run-regression.mjs --full
```

If the optional runner is absent, use the underlying commands:

```bash
(cd server && npm run build && npm test)
(cd client && npm run build)
(cd client && node --experimental-strip-types --test tests/*.test.ts)
(cd client && npx tsc --project tests/tsconfig.json --noEmit)
```

The full regression runner additionally checks the test EPUB fixtures with EPUBCheck. Separately confirm a newly translated book passes EPUBCheck, opens in a reader, and preserves navigation/formatting/manual corrections. Check `docs/RELEASE_CHECKLIST.md` before proceeding.

## G. Sync the release commit to GitHub

```bash
git status --short
git branch --show-current
git push origin main
```

If the `git status` output is nonempty, inspect and resolve it before tagging. If you have other commits still ahead of `origin/main`, review them; the release tag will mark *your current HEAD*.

## H. Create and push the annotated tag

Check that the tag does not exist:

```bash
git tag -l v1.0.0
```

When all tests and checks are complete:

```bash
git tag -a v1.0.0 -m "Book Translator v1.0.0"
git push origin v1.0.0
```

Verify the tag points to the intended commit:

```bash
git show --no-patch --format=fuller v1.0.0
git rev-parse HEAD
git rev-list -n 1 v1.0.0
```

The last two hash values must match. **Do not use `--force` to move a release tag**.

## I. Publish on GitHub

1. Open `https://github.com/LukeJordanDavies/book-translator`.
2. Open **Releases** → **Draft a new release**.
3. Choose existing tag **`v1.0.0`**.
4. Title: **Book Translator v1.0.0**.
5. Paste the content from `docs/RELEASE_NOTES_v1.0.0.md` into the release description.
6. For a first stable source release, leave **Pre-release** unchecked. Review the description and choose **Publish release**. You can save it as a draft instead if final checks are incomplete.

GitHub will offer automatic source-code archives. **Do not attach the SQLite database, private books, `.env`, or an untested desktop executable**. No custom binary attachment is required for this source release.

## J. Verify publication

Open the repository Releases page. Confirm that `v1.0.0` exists, the linked commit is correct, release notes render, and the README/setup instructions are available. If everything passes, update the README's status from "Release candidate" to "v1.0.0 source release" in a follow-up commit (or do this before tagging).

## Historical data caveat

The project's SQLite database was previously tracked and later removed from tracking. **It can still be present in Git history even though the current release archive excludes it.** Check whether those historical commits contain anything private. If they do, consult GitHub guidance for removing sensitive information from history, and treat exposed credentials as compromised; don't attempt history rewriting just to resolve a routine release preflight warning.
