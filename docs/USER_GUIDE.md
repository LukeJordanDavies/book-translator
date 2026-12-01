# User Guide

This guide describes the local React interface. The application currently imports and exports **EPUB** files only.

## Before you begin

Start the API in `server/` (`npm run dev`) and the frontend in `client/` (`npm run dev`). The backend requires `OPENAI_API_KEY` in `server/.env` before translating text. The browser uses the local address printed by Vite.

## 1. Add a book

1. Open **Library**.
2. Select an EPUB file and upload it. The backend accepts `.epub` uploads up to 15 MB.
3. Wait for the chapters to be extracted and appear in your library.
4. Open the imported book and choose a chapter.

The app stores the original EPUB in SQLite for later reconstruction. If import fails, see [Troubleshooting](TROUBLESHOOTING.md).

## 2. Configure translation

Choose **Translate** and set:

- **Target language:** English, French, Spanish, German, Italian, or Japanese.
- **Style:** Literary (more natural narrative prose) or Faithful (closer to the source).
- **Context:** Use previous chapters, or None.

Settings identify a distinct set of saved translations. Switching settings can show a different completion count; it doesn't mean your earlier translations were deleted.

### Glossary

Add preferred translations for names, places, and recurring terms before starting a full book. For instance, `The Silver Vale` might become `le Val Argenté` in French. Check results for grammar and inflection—glossary guidance is not a guarantee of exact wording.

## 3. Translate and monitor progress

You can translate selected passages, chapter batches, or a full book. Use **Start**, **Pause**, and **Resume** in the Translate view to control a full-book job. A job may continue on the backend when you switch workspace views. Progress is saved so completed blocks generally survive restarts.

If a progress request fails, **check job status before starting another operation**. A connection failure doesn't prove the server-side job has stopped.

## 4. Review and correct

Open **Review** for side-by-side original and translated text. Use the chapter selector, search, filters, and focused view to inspect passages.

For a translated passage:

1. Choose **Edit translation**.
2. Change the editable text sections. For formatted passages, structural XHTML elements remain protected.
3. Save the correction. The app saves both readable text and the XHTML used for export.
4. The translation is marked **manually protected**, so automatic retranslation can't silently overwrite it.

Use **Release protection** only when you deliberately want to permit a later AI retranslation. Releasing protection does not delete the corrected text or trigger an AI request by itself.

## 5. Quality and export

Open **Quality** and inspect missing translations, terminology inconsistencies, or other warnings. Review acknowledgements are tied to saved wording: if that wording changes, an earlier acknowledgement should not be treated as approval of the new text.

Open **Export**, check readiness, and download the translated EPUB. The export pipeline checks completeness and EPUB references/structure. If export is blocked, address the reported issues before retrying.

After export:

1. Run `epubcheck path/to/translated-book.epub` in a terminal.
2. Open the EPUB in a reading application.
3. Inspect chapter navigation, italics, tables, images/captions, footnotes, and the passages you manually corrected.

## Notes on quality and limitations

- EPUB import does not imply perfect support for every unusual publisher-specific layout.
- Automatic quality checks don't replace literary proofreading.
- Some descriptive metadata, such as image `alt` text, is not automatically translated.
- An exported file can pass EPUBCheck while still containing awkward translation or rendering differently in different readers.
- Books and translations are held in a local SQLite database. Back it up before destructive testing.
