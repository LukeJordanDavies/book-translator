import JSZip from "jszip";
import * as cheerio from "cheerio";
import { isTag, type Element } from "domhandler";
import type {
  EpubReferenceIssue,
} from "./epubReferenceValidationService.js";

// Explicit EPUB 3 and DPUB-ARIA note semantics.
const NOTE_EPUB_TYPES = new Set([
  "noteref", "backlink", "footnote", "endnote",
  "footnotes", "endnotes",
]);
const NOTE_ROLES = new Set([
  "doc-noteref", "doc-backlink", "doc-footnote",
  "doc-endnote", "doc-footnotes", "doc-endnotes",
]);

// Recognise common EPUB 2 naming conventions without requiring epub:type.
// This deliberately doesn't attempt to understand every publisher's naming.
const LEGACY_NOTE_HINT = /(?:^|[\/#._-])(?:fn|footnote|endnote|endnotes|notes?|ntf)[-_]?[0-9a-z-]*(?:$|[\/#._-])/i;
const XHTML_FILE = /\.(?:xhtml|html|htm)$/i;

function tokens(value: string | undefined): string[] {
  return (value ?? "").toLowerCase().trim().split(/\s+/u).filter(Boolean);
}

function hasNoteSemantics(
  $: ReturnType<typeof cheerio.load>,
  element: Element
): boolean {
  return (
    tokens($(element).attr("epub:type"))
      .some((item) => NOTE_EPUB_TYPES.has(item)) ||
    tokens($(element).attr("role"))
      .some((item) => NOTE_ROLES.has(item))
  );
}

function isNoteContainer(
  $: ReturnType<typeof cheerio.load>,
  element: Element
): boolean {
  return hasNoteSemantics($, element) ||
    LEGACY_NOTE_HINT.test($(element).attr("id") ?? "") ||
    LEGACY_NOTE_HINT.test($(element).attr("name") ?? "");
}

function inNoteContainer(
  $: ReturnType<typeof cheerio.load>,
  element: Element
): boolean {
  return $(element).parents().toArray().some(
    (parent) => isNoteContainer($, parent)
  );
}

interface NoteRecord {
  identity: string;
  reference: string;
  detail: string;
}

function snapshotDocument(
  xhtml: string,
  filename: string
): NoteRecord[] {
  const $ = cheerio.load(xhtml, { xmlMode: true });
  const records: NoteRecord[] = [];

  
  $("*").each((_index, element) => {
    // Ensure the node is an actual element.
    // This narrows AnyNode to Element.
    if (!isTag(element)) {
      return;
    }

    const tag = element.name.toLowerCase();
    const id = $(element).attr("id") ?? "";
    const name = $(element).attr("name") ?? "";
    const href = $(element).attr("href") ?? "";
    const epubType = $(element).attr("epub:type") ?? "";
    const role = $(element).attr("role") ?? "";
    const noteContainer = isNoteContainer($, element);
    const insideNote = inNoteContainer($, element);
    const noteFile = LEGACY_NOTE_HINT.test(filename);

    // Store note references and return links. Text content is intentionally
    // not compared: note prose and translated link labels may legitimately change.
    if (
      tag === "a" && href &&
      (noteContainer || insideNote || noteFile || LEGACY_NOTE_HINT.test(href))
    ) {
      records.push({
        identity: JSON.stringify(["link", tag, id, name, href, epubType, role]),
        reference: href,
        detail: `note link href=${JSON.stringify(href)}`,
      });
    }

    // Store note targets (including EPUB 2 <a name="fn1"> anchors),
    // note sections, and any named anchors inside note containers.
    if (
      (noteContainer || insideNote) &&
      (id || name || hasNoteSemantics($, element))
    ) {
      records.push({
        identity: JSON.stringify(["anchor", tag, id, name, epubType, role]),
        reference: id || name || epubType || role,
        detail: `note target ${tag} id=${JSON.stringify(id)} name=${JSON.stringify(name)}`,
      });
    }
  });

  return records;
}

async function snapshotArchive(zip: JSZip): Promise<Map<string, NoteRecord[]>> {
  const result = new Map<string, NoteRecord[]>();
  for (const [filename, file] of Object.entries(zip.files)) {
    if (file.dir || !XHTML_FILE.test(filename)) continue;
    result.set(filename, snapshotDocument(await file.async("string"), filename));
  }
  return result;
}

function recordCounts(records: readonly NoteRecord[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of records) {
    counts.set(record.identity, (counts.get(record.identity) ?? 0) + 1);
  }
  return counts;
}

/**
 * Compare original and exported EPUB note references and anchors.
 * A retargeted link to an existing but DIFFERENT anchor is detected too.
 * This is intentionally a structural check, not a translation-quality check.
 */
export async function inspectEpubNoteIntegrity(
  originalZip: JSZip,
  exportedZip: JSZip
): Promise<EpubReferenceIssue[]> {
  const [before, after] = await Promise.all([
    snapshotArchive(originalZip),
    snapshotArchive(exportedZip),
  ]);
  const issues: EpubReferenceIssue[] = [];

  for (const filename of new Set([...before.keys(), ...after.keys()])) {
    const originalRecords = before.get(filename) ?? [];
    const exportedRecords = after.get(filename) ?? [];
    const originalCounts = recordCounts(originalRecords);
    const exportedCounts = recordCounts(exportedRecords);

    // Compare as multisets: link and anchor order may change during translation,
    // but each original destination and structural note identifier must survive.
    for (const [identity, count] of originalCounts) {
      const actual = exportedCounts.get(identity) ?? 0;
      if (count <= actual) continue;
      const record = originalRecords.find((item) => item.identity === identity)!;
      issues.push({
        kind: "modified_note_reference",
        file: filename,
        reference: record.reference,
        message: `Missing or changed ${record.detail} (${count - actual} occurrence(s)).`,
      });
    }

    for (const [identity, count] of exportedCounts) {
      const originalCount = originalCounts.get(identity) ?? 0;
      if (count <= originalCount) continue;
      const record = exportedRecords.find((item) => item.identity === identity)!;
      issues.push({
        kind: "modified_note_reference",
        file: filename,
        reference: record.reference,
        message: `Unexpected or changed ${record.detail} (${count - originalCount} occurrence(s)).`,
      });
    }
  }

  return issues;
}
