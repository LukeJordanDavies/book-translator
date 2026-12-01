import { createHash } from 'node:crypto';

export const SETTINGS = Object.freeze({
  targetLanguage: 'French',
  style: 'literary',
  contextMode: 'previous',
});
export const FIXTURE_TITLE = 'The Silver Vale — End-to-End Test';
export const FIXTURE_NAME = 'silver-vale-e2e.epub';
export const GLOSSARY_TERM = 'The Silver Vale';
export const GLOSSARY_TRANSLATION = 'le Val Argenté';
export const ORIGINAL_CORRECTION = 'Mira kept exactly three silver coins in her pocket.';
export const MANUAL_CORRECTION = "Mira conservait exactement trois pièces d'argent dans sa poche.";
export const PACKAGE_IDENTIFIER = 'urn:uuid:02f30d82-8bba-4eab-9b75-c76b1438e2e0';

export function requireLoopbackUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('Invalid --base-url.'); }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.protocol !== 'http:' || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('For safety, --base-url must be an HTTP loopback server such as http://127.0.0.1:3001.');
  }
  return url.origin;
}

export function parseArgs(args) {
  const validModes = ['--help', '--prepare', '--status', '--finish'];
  let mode = null;
  let baseUrl = 'http://127.0.0.1:3001';
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (validModes.includes(arg)) {
      if (mode) throw new Error('Choose exactly one mode.');
      mode = arg;
    } else if (arg === '--base-url') {
      if (!args[i + 1]) throw new Error('Missing --base-url value.');
      baseUrl = args[++i];
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return { mode: mode ?? '--help', baseUrl: requireLoopbackUrl(baseUrl) };
}

export function positiveId(value) { return Number.isSafeInteger(value) && value > 0; }
export function sha256(data) { return createHash('sha256').update(data).digest('hex'); }
export function queryString(settings = SETTINGS) { return new URLSearchParams(settings).toString(); }
export function assertImportedBook(book) {
  if (!book || book.title !== FIXTURE_TITLE || !Array.isArray(book.chapters) || book.chapters.length !== 2) {
    throw new Error('The imported book is not the expected two-chapter E2E fixture.');
  }
  const blocks = book.chapters.flatMap(ch => ch.blocks ?? []);
  if (blocks.length < 6 || !blocks.some(b => b.text === ORIGINAL_CORRECTION && positiveId(b.databaseId))) {
    throw new Error('Fixture blocks were not extracted as expected.');
  }
  return blocks;
}
export function assessProgress(progress) {
  if (!progress || !Number.isInteger(progress.totalBlocks) || !Number.isInteger(progress.translatedBlocks) || progress.totalBlocks <= 0 || progress.translatedBlocks < 0 || progress.translatedBlocks > progress.totalBlocks) {
    throw new Error('Translation progress response is malformed.');
  }
  return {
    total: progress.totalBlocks,
    completed: progress.translatedBlocks,
    missing: progress.totalBlocks - progress.translatedBlocks,
    complete: progress.finished === true && progress.translatedBlocks === progress.totalBlocks,
  };
}
export function assertNotReady(readiness) {
  if (!readiness || readiness.ready !== false) throw new Error('Export should be blocked for a new, untranslated EPUB.');
}
export function assertReady(readiness) {
  if (!readiness || readiness.canProceed !== true || readiness.missingBlocks !== 0) {
    throw new Error(`EPUB export is not ready: ${JSON.stringify(readiness?.blockers ?? [])}`);
  }
}
export function chosenCorrectionBlock(book) {
  const blocks = assertImportedBook(book);
  const block = blocks.find(b => b.text === ORIGINAL_CORRECTION);
  if (!block || !positiveId(block.databaseId)) throw new Error('Could not locate correction passage.');
  const chapter = book.chapters.find(ch => ch.blocks.some(b => b.databaseId === block.databaseId));
  if (!chapter?.id) throw new Error('Could not locate correction chapter.');
  return { ...block, chapterId: chapter.id };
}
export function correctedParts(preview) {
  if (!preview || !/^[0-9a-f]{64}$/.test(preview.version) || !Array.isArray(preview.parts) || preview.parts.length !== 1 || preview.parts[0].index !== 0 || !preview.parts[0].text?.trim()) {
    throw new Error('Expected one editable text section for the simple correction paragraph.');
  }
  return [{ index: 0, text: MANUAL_CORRECTION }];
}
export function assertProtected(chapterReview, blockId) {
  const block = chapterReview?.blocks?.find(x => x.blockId === blockId);
  if (!block || block.isManualEdit !== true || block.exportable !== true) {
    throw new Error('The corrected passage is not protected and exportable.');
  }
}
export function checkGlossaryUse(book, translationsByChapter) {
  let total = 0;
  let matches = 0;
  const missingBlockIds = [];
  const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
  for (const chapter of book.chapters) {
    const translated = translationsByChapter[chapter.id] ?? [];
    const map = new Map(translated.map(row => [row.blockId, row.translatedText]));
    for (const block of chapter.blocks) {
      if (!String(block.text ?? '').includes(GLOSSARY_TERM)) continue;
      total++;
      if (fold(map.get(block.databaseId)).includes('val argente')) matches++;
      else missingBlockIds.push(block.databaseId);
    }
  }
  return { total, matches, missingBlockIds };
}
export function decodeXmlEntities(input) {
  return input.replace(/&#(x[0-9a-f]+|\d+);/gi, (_match, code) => {
    const point = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1),16) : parseInt(code,10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  }).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'");
}
export function verifyEpubContents({ opf, nav, chapter1, chapter2, originalImage, translatedImage }) {
  const problems = [];
  if (!/<dc:language(?:\s[^>]*)?>\s*fr\s*<\/dc:language>/i.test(opf)) problems.push('The OPF language is not fr.');
  if (!opf.includes(PACKAGE_IDENTIFIER)) problems.push('The publication identifier was changed.');
  if (!nav.includes('Text/ch1.xhtml') || !nav.includes('Text/ch2.xhtml')) problems.push('Table of contents destinations changed.');
  if (!/<em(?:\s|>)/i.test(chapter1)) problems.push('Italic formatting was lost.');
  if (!chapter1.includes('Images/bridge.png')) problems.push('The image reference was lost.');
  if (!chapter2.includes('href="#bridge-note"') || !chapter2.includes('id="bridge-note"')) problems.push('The footnote link was broken.');
  const text = decodeXmlEntities(chapter1.replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ');
  if (!text.includes(MANUAL_CORRECTION)) problems.push('The manual correction is missing from the exported XHTML.');
  if (!Buffer.isBuffer(translatedImage) || !translatedImage.equals(originalImage)) problems.push('The original embedded PNG changed.');
  return problems;
}
