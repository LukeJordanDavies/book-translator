# Book Translator v1.0.0

**First source-code release — local EPUB translation application**

Book Translator is a React and TypeScript web application with a Node.js/Express backend and SQLite storage. It translates EPUB books with the OpenAI API while aiming to preserve the original book's structure.

## Highlights

- **Import and organise EPUB books** in a local library.
- **Translate chapters or whole books**, choosing literary or faithful style and optional previous-chapter context.
- **Maintain a book-specific glossary** for recurring names, places, and terminology.
- **Pause, resume and recover translation jobs** with saved progress.
- **Review originals and translations side by side** and save manual corrections.
- **Protect manual edits** against accidental automatic overwrites.
- **Export translated EPUBs** with formatting, reference, note, image, and navigation integrity checks.
- **Check quality and export readiness** before downloading a translated file.
- **Use a responsive workspace** with clear status messages and keyboard navigation enhancements.

## Installation

This is a **source release**, not a ready-to-install desktop app. Clone the repository and follow the [README](../README.md) to install the separate `server` and `client` dependencies, configure `server/.env`, and run the application locally.

Translation requires your own OpenAI API key. API requests may incur charges under your account.

## Validation

Before publishing this release, confirm:

- Backend and frontend builds and test suites pass.
- EPUB compatibility fixtures pass EPUBCheck.
- A real end-to-end EPUB import, translation, manual correction, and export has been tested.
- A translated EPUB passes EPUBCheck and opens correctly in one or more EPUB readers.

## Known limitations

- Only `.epub` import is supported.
- The server is a local single-user development service without production-grade authentication or user isolation. Do not deploy it publicly as-is.
- Some uncommon EPUB markup may require further compatibility improvements.
- Image `alt` text is not automatically localised.
- Translation accuracy and stylistic quality must be reviewed manually.
- There is no native installer, hosted service, or guarantee of compatibility with every EPUB reader.

**Copyright and privacy:** Process books you are entitled to use. Imported text and relevant context are sent to the configured OpenAI API during translation. Never commit API keys, private EPUBs or SQLite database content.

## Credits

Initial release of the Book Translator project.
