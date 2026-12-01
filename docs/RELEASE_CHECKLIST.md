# Version 1.0 Release Checklist

This document is a **checklist**, not a declaration that version 1.0 has been released.

## Source and secrets

- [ ] No `.env` files, actual API keys, private EPUBs or generated translated books are tracked.
- [ ] `server/data/book-translator.sqlite*` is ignored and not tracked in the current Git index.
- [ ] The release commit is tagged only after all required checks pass.
- [ ] A project-wide license has been chosen or the absence of one is explicitly acknowledged.

## Automated verification

- [ ] `cd server && npm run build && npm test`
- [ ] `cd client && npm run build`
- [ ] `cd client && node --experimental-strip-types --test tests/*.test.ts`
- [ ] `cd client && npx tsc --project tests/tsconfig.json --noEmit`
- [ ] Run the optional root regression runner with `--full` if present.
- [ ] Validate source and translated test EPUBs using EPUBCheck.

## Real usage

- [ ] Import a new EPUB and inspect its chapter order.
- [ ] Start, pause, resume and complete a full-book translation.
- [ ] Confirm glossary handling and previous-chapter context on a small test book.
- [ ] Compare side-by-side passages; save a correction and confirm protection remains after restart.
- [ ] Release protection on a disposable passage and check the saved text stays unchanged.
- [ ] Confirm Quality, Export readiness and reference diagnostics.
- [ ] Download the translated EPUB and inspect headings, italics, tables, images/captions, footnotes and internal navigation in at least one reader.
- [ ] Verify failed requests produce useful recovery messages; don't duplicate translation jobs.
- [ ] Verify narrow layouts, keyboard navigation and focus indicators.

## Documentation and communication

- [ ] README commands were exercised from a fresh checkout.
- [ ] API and architecture docs match the release commit.
- [ ] Screenshots, if added, match the actual UI and contain no private data.
- [ ] Known limitations are documented honestly.
- [ ] Create a change summary for v1.0 and decide whether to add a `LICENSE` file.

## Release commands (only after checks pass)

```bash
# From the repository root
git status
git log -1 --oneline
# Do not run the following until you're ready to publish:
# git tag -a v1.0.0 -m 'Book Translator v1.0.0'
# git push origin v1.0.0
```

Version tagging and a GitHub Release belong to **Milestone 17 — Step 5**, not this documentation step.
