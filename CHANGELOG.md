# Changelog

Notable changes to **Book Translator** are recorded here. The project is a personal-use, local EPUB translation application.

## [1.0.0] — Initial source release

### Added

- EPUB import and local book library with chapter and passage extraction.
- Whole-book and per-chapter translation using the OpenAI API, with literary and faithful styles and optional previous-chapter context.
- Persistent translation jobs with progress, pause/resume and interrupted-job recovery.
- Book-specific glossary terms and consistency/quality-review workflows.
- Side-by-side original/translation reader, passage searching and filtering, and manual translation editing.
- Persistent protection of manually edited passages against automated overwrites, with explicit release of protection.
- EPUB export with integrity checks for XHTML, internal references, footnotes and endnotes, images/captions, navigation and metadata.
- Responsive Library, Translate, Review, Quality and Export workspace, job status, error recovery, and keyboard accessibility improvements.
- Automated backend/frontend regression suites, EPUB compatibility fixtures and end-to-end testing tools.

### Limitations

- EPUB input only; no PDF, DOCX, or OCR support.
- Local single-user development application; the backend is not designed to be exposed publicly.
- Live translation uses the OpenAI API and requires an API key and an internet connection.
- Some unusual EPUB content may not be supported; review output in a reader. Image alternative text is not automatically translated.
- AI translation quality requires human review; EPUBCheck validates format rather than literary quality.
- No packaged native desktop installer is provided. Run the client and server locally.

### Release verification

The release tag should be created only after the repository's automated test suites, EPUBCheck, and a manual translation/export smoke test have passed. The existence of this changelog does not by itself mean the release is published.
