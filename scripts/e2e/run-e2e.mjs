#!/usr/bin/env node
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  SETTINGS, FIXTURE_TITLE, FIXTURE_NAME, GLOSSARY_TERM, GLOSSARY_TRANSLATION,
  parseArgs, sha256, positiveId, queryString, assertImportedBook,
  assertNotReady, assessProgress, assertReady, chosenCorrectionBlock,
  correctedParts, assertProtected, MANUAL_CORRECTION, verifyEpubContents, checkGlossaryUse,
} from './e2e-core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixturePath = path.join(root, 'scripts/e2e/fixtures', FIXTURE_NAME);
const reports = path.join(root, 'release-reports');
const statePath = path.join(reports, 'e2e-translation-state.json');
const resultsPath = path.join(reports, 'e2e-translation-result.json');

function help() {
  console.log(`Milestone 17 — Step 2: End-to-end translation test

Run from the book-translator repository root, with the backend running.

  node scripts/e2e/run-e2e.mjs --prepare   Upload test EPUB, add glossary, check export blocked
  node scripts/e2e/run-e2e.mjs --status    Read-only translation progress
  node scripts/e2e/run-e2e.mjs --finish    After translating in the UI: save manual correction and verify export

Options:
  --base-url http://127.0.0.1:3001     Optional local server URL

--prepare and --finish write ONLY to a newly imported E2E test book in your local
application database. They never start translation or make OpenAI requests.
--finish writes release-reports/e2e-translated-book-ID.epub and a JSON result.
Back up your database first. To start a new run, manually archive/remove the
local release-reports/e2e-translation-state.json after checking its book ID.
`);
}

async function request(baseUrl, route, { method = 'GET', body, headers } = {}) {
  const options = { method, headers: { ...headers }, signal: AbortSignal.timeout(30000) };
  if (body !== undefined) {
    options.body = body instanceof FormData ? body : JSON.stringify(body);
    if (!(body instanceof FormData)) options.headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(baseUrl + route, options);
  if (!response.ok) {
    const detail = (await response.text()).slice(0,500);
    throw new Error(`${method} ${route} returned HTTP ${response.status}: ${detail}`);
  }
  return response;
}
async function json(baseUrl, route, options) { return (await request(baseUrl, route, options)).json(); }
async function health(baseUrl) {
  const result = await json(baseUrl, '/api/health');
  if (result.status !== 'ok') throw new Error('Local server health check failed.');
  console.log('Local backend is responding.');
}
async function readState(baseUrl) {
  let state;
  try { state = JSON.parse(await fs.readFile(statePath, 'utf8')); }
  catch { throw new Error('No E2E state file. Run --prepare first.'); }
  const fixture = await fs.readFile(fixturePath);
  if (!positiveId(state.bookId) || state.fixtureHash !== sha256(fixture) || state.baseUrl !== baseUrl || state.filename !== FIXTURE_NAME) {
    throw new Error('E2E state does not match this fixture or local backend.');
  }
  return state;
}
async function loadBook(baseUrl, state) {
  const book = await json(baseUrl, `/api/books/${state.bookId}`);
  if (book.filename !== FIXTURE_NAME || book.title !== FIXTURE_TITLE) {
    throw new Error('State book ID does not point to our test fixture. Refusing to edit.');
  }
  assertImportedBook(book);
  return book;
}
async function getProgress(baseUrl, state) {
  return json(baseUrl, `/api/translation-jobs/by-book/${state.bookId}?${queryString()}`);
}
async function prepare(baseUrl) {
  if (existsSync(statePath)) throw new Error('Existing E2E state found; use --status/--finish or archive the state before a new --prepare.');
  await health(baseUrl);
  const fixture = await fs.readFile(fixturePath);
  const form = new FormData();
  form.append('book', new Blob([fixture], { type: 'application/epub+zip' }), FIXTURE_NAME);
  const uploaded = await json(baseUrl, '/api/books/upload', { method: 'POST', body: form });
  if (!positiveId(uploaded.bookId)) throw new Error('Upload did not return a valid book ID.');
  const state = { schema: 1, bookId: uploaded.bookId, filename: FIXTURE_NAME, fixtureHash: sha256(fixture), baseUrl, settings: SETTINGS, startedAt: new Date().toISOString() };
  await fs.mkdir(reports, { recursive: true });
  // Persist immediately after successful upload so a later check cannot accidentally create a duplicate.
  await fs.writeFile(statePath, JSON.stringify(state, null, 2) + '\n');
  const book = await loadBook(baseUrl, state);
  const blocks = assertImportedBook(book);
  const glossary = await json(baseUrl, `/api/books/${state.bookId}/glossary`, {
    method: 'POST', body: { targetLanguage: 'French', sourceTerm: GLOSSARY_TERM, translatedTerm: GLOSSARY_TRANSLATION, category: 'place' },
  });
  if (!glossary.entry) throw new Error('Glossary entry was not created.');
  const snapshot = await getProgress(baseUrl, state);
  const progress = assessProgress(snapshot.progress);
  if (progress.completed !== 0) throw new Error('New E2E book unexpectedly has saved translations.');
  const validation = await json(baseUrl, '/api/exports/validate', { method: 'POST', body: { bookId: state.bookId, settings: SETTINGS } });
  assertNotReady(validation);
  console.log(`PASS: Imported ${FIXTURE_TITLE} as book ID ${state.bookId} (${book.chapters.length} chapters, ${blocks.length} extracted text blocks).`);
  console.log('PASS: Glossary entry saved and untranslated-book export correctly blocked.');
  console.log('\nNEXT: Open http://localhost:5173, choose this new test book, select French / Literary / Previous,');
  console.log('translate the WHOLE book, and check the glossary, progress, chapter reader and pause/resume controls.');
  console.log('When translation is complete, run: node scripts/e2e/run-e2e.mjs --finish');
}
async function status(baseUrl) {
  await health(baseUrl);
  const state = await readState(baseUrl);
  await loadBook(baseUrl, state);
  const snapshot = await getProgress(baseUrl, state);
  const summary = assessProgress(snapshot.progress);
  console.log(JSON.stringify({ bookId: state.bookId, jobStatus: snapshot.job?.status ?? 'not started', ...summary }, null, 2));
  if (!summary.complete) console.log('Finish translating in the app before running --finish.');
}
function zipMember(zip, name) {
  try { return execFileSync('unzip', ['-p', zip, name], { maxBuffer: 5 * 1024 * 1024 }); }
  catch { throw new Error(`Missing or unreadable EPUB archive member: ${name}`); }
}
async function finish(baseUrl) {
  await health(baseUrl);
  const state = await readState(baseUrl);
  const book = await loadBook(baseUrl, state);
  const progress = assessProgress((await getProgress(baseUrl, state)).progress);
  if (!progress.complete) throw new Error(`Book is not fully translated (${progress.completed}/${progress.total}). No edits or exports performed.`);
  const { databaseId, chapterId } = chosenCorrectionBlock(book);
  const chapterRoute = `/api/manual-review/chapter/${state.bookId}/${encodeURIComponent(chapterId)}?${queryString()}`;
  let chapterReview = await json(baseUrl, chapterRoute);
  const priorBlock = chapterReview.blocks?.find(b => b.blockId === databaseId);
  if (!priorBlock?.isManualEdit) {
    const preview = await json(baseUrl, `/api/manual-translations/${databaseId}?${queryString()}`);
    const parts = correctedParts(preview);
    const saved = await json(baseUrl, `/api/manual-translations/${databaseId}`, {
      method: 'PUT', body: { settings: SETTINGS, expectedVersion: preview.version, parts },
    });
    if (saved.translatedText !== MANUAL_CORRECTION) throw new Error('Manual edit did not return the expected corrected text.');
    console.log('PASS: Saved manual correction through the application API.');
  } else {
    console.log('The fixture passage is already protected; skipping a duplicate manual edit.');
  }
  chapterReview = await json(baseUrl, chapterRoute);
  assertProtected(chapterReview, databaseId);
  const bookReview = await json(baseUrl, `/api/manual-review/book/${state.bookId}?${queryString()}`);
  if (!bookReview.translationComplete || bookReview.manuallyCorrected < 1) throw new Error('Book-wide manual review does not show the protected correction.');
  const translationsByChapter = {};
  for (const chapter of book.chapters) {
    const saved = await json(baseUrl, `/api/translations/chapter/${state.bookId}/${encodeURIComponent(chapter.id)}?${queryString()}`);
    if (!Array.isArray(saved.translations)) throw new Error('Saved chapter translations response is malformed.');
    translationsByChapter[chapter.id] = saved.translations;
  }
  const glossary = checkGlossaryUse(book, translationsByChapter);
  const warnings = glossary.missingBlockIds.length
    ? [`Glossary term not found in ${glossary.missingBlockIds.length} expected passage(s): ${glossary.missingBlockIds.join(', ')}. Review translations manually.`]
    : [];
  const readiness = await json(baseUrl, `/api/export-readiness/${state.bookId}?${queryString()}`);
  assertReady(readiness);
  const response = await request(baseUrl, '/api/exports/download', { method: 'POST', body: { bookId: state.bookId, settings: SETTINGS } });
  const exported = Buffer.from(await response.arrayBuffer());
  if (exported.length < 500 || exported.subarray(0,4).toString('hex') !== '504b0304') throw new Error('Export is not a nonempty ZIP/EPUB.');
  const outPath = path.join(reports, `e2e-translated-book-${state.bookId}.epub`);
  await fs.mkdir(reports, { recursive: true });
  await fs.writeFile(outPath, exported);
  const originalImage = zipMember(fixturePath, 'OEBPS/Images/bridge.png');
  const problems = verifyEpubContents({
    opf: zipMember(outPath, 'OEBPS/content.opf').toString('utf8'),
    nav: zipMember(outPath, 'OEBPS/nav.xhtml').toString('utf8'),
    chapter1: zipMember(outPath, 'OEBPS/Text/ch1.xhtml').toString('utf8'),
    chapter2: zipMember(outPath, 'OEBPS/Text/ch2.xhtml').toString('utf8'),
    originalImage,
    translatedImage: zipMember(outPath, 'OEBPS/Images/bridge.png'),
  });
  const result = { schema: 1, bookId: state.bookId, checkedAt: new Date().toISOString(), settings: SETTINGS,
    progress, manualCorrectionProtected: true, readiness: readiness.status, exportedFile: path.relative(root,outPath),
    checks: { originalChapters: 2, protectedEdit: true, metadataAndContentPassed: problems.length === 0 },
    problems, glossary, warnings };
  await fs.writeFile(resultsPath, JSON.stringify(result,null,2) + '\n');
  if (problems.length) throw new Error(`EPUB verification failed:\n- ${problems.join('\n- ')}`);
  console.log(`PASS: Full translation (${progress.completed}/${progress.total}), manual edit protection, readiness, EPUB export and structure.`);
  console.log(`Exported EPUB: ${path.relative(root,outPath)}`);
  console.log(`JSON report: ${path.relative(root,resultsPath)}`);
  console.log(`Glossary use: ${glossary.matches}/${glossary.total} relevant passages. ${warnings.length ? warnings.join(' ') : 'No glossary-match warnings.'}`);
  console.log('NEXT: run EPUBCheck on the exported EPUB and open it in an EPUB reader (Milestone 17 Step 3).');
}
async function main() {
  const { mode, baseUrl } = parseArgs(process.argv.slice(2));
  if (mode === '--help') { help(); return; }
  if (mode === '--prepare') await prepare(baseUrl);
  else if (mode === '--status') await status(baseUrl);
  else if (mode === '--finish') await finish(baseUrl);
}
main().catch(error => { console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
