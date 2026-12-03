import type JSZip from "jszip";
import * as cheerio from "cheerio";
import path from "node:path";
import { SyntaxValidator } from "fast-xml-validator";

import {
  inspectEpubReferences,
  type EpubReferenceIssue,
} from "./epubReferenceValidationService.js";

export interface LegacyReference {
  sourceFile: string;
  originalReference: string;
  fragment: string;
  issueKind: EpubReferenceIssue["kind"];
}

export interface AnchorDestination {
  filename: string;
  fragment: string;
}

export type AnchorIndex = Map<
  string,
  AnchorDestination[]
>;

export interface RepairedReference {
  sourceFile: string;
  originalReference: string;
  repairedReference: string;
  destinationFile: string;
  fragment: string;
  occurrences: number;
}

export interface UnresolvedReference {
  sourceFile: string;
  originalReference: string;
  reason: string;
}

export interface ReferenceRepairResult {
  repaired: RepairedReference[];
  unresolved: UnresolvedReference[];
}

const LEGACY_DOCUMENT_EXTENSION =
  /\.(?:doc|docx)$/i;

const URL_SCHEME =
  /^[a-z][a-z0-9+.-]*:/i;

export function parseLegacyReference(
  issue: EpubReferenceIssue
): LegacyReference | null {
  // Only consider broken file references.
  if (
    issue.kind !== "invalid_reference" &&
    issue.kind !== "missing_resource"
  ) {
    return null;
  }

  const reference = issue.reference.trim();

  // Never attempt to repair external URLs.
  if (
    URL_SCHEME.test(reference) ||
    reference.startsWith("//")
  ) {
    return null;
  }

  const hashIndex = reference.indexOf("#");

  // A destination anchor is required.
  if (hashIndex === -1) {
    return null;
  }

  const encodedPath =
    reference.slice(0, hashIndex);

  const encodedFragment =
    reference.slice(hashIndex + 1);

  if (!encodedPath || !encodedFragment) {
    return null;
  }

  let documentPath: string;
  let fragment: string;

  try {
    documentPath = decodeURIComponent(
      encodedPath
    );

    fragment = decodeURIComponent(
      encodedFragment
    );
  } catch {
    return null;
  }

  if (
    URL_SCHEME.test(documentPath) ||
    documentPath.startsWith("//") ||
    documentPath.includes("\\") ||
    documentPath.includes("?")
  ) {
    return null;
  }

  if (
    !LEGACY_DOCUMENT_EXTENSION.test(
      documentPath
    )
  ) {
    return null;
  }

  if (
    !fragment.trim() ||
    fragment.startsWith("epubcfi(")
  ) {
    return null;
  }

  return {
    sourceFile: issue.file,
    originalReference: reference,
    fragment,
    issueKind: issue.kind,
  };
}

export async function detectLegacyReferences(
  zip: JSZip
): Promise<LegacyReference[]> {
  const report =
    await inspectEpubReferences(zip);

  const references: LegacyReference[] = [];

  for (const issue of report.issues) {
    const legacyReference =
      parseLegacyReference(issue);

    if (legacyReference) {
      references.push(legacyReference);
    }
  }

  return references;
}

const XHTML_EXTENSION =
  /\.(?:xhtml|html|htm)$/i;

export async function buildAnchorIndex(
  zip: JSZip
): Promise<AnchorIndex> {
  const index: AnchorIndex = new Map();

  for (const [filename, file] of Object.entries(
    zip.files
  )) {
    if (
      file.dir ||
      !XHTML_EXTENSION.test(filename)
    ) {
      continue;
    }

    const xhtml = await file.async("string");

    const $ = cheerio.load(xhtml, {
      xmlMode: true,
    });

    $.root()
      .find("*")
      .each((_index, element) => {
        const node = $(element);

        const anchors = new Set<string>();

        const id =
          node.attr("id") ??
          node.attr("xml:id");

        if (id) {
          anchors.add(id);
        }

        if (
          element.tagName.toLowerCase() === "a"
        ) {
          const name = node.attr("name");

          if (name) {
            anchors.add(name);
          }
        }

        for (const fragment of anchors) {
          const destinations =
            index.get(fragment) ?? [];

          destinations.push({
            filename,
            fragment,
          });

          index.set(
            fragment,
            destinations
          );
        }
      });
  }

  return index;
}

export function findUniqueAnchor(
  index: AnchorIndex,
  fragment: string
): AnchorDestination | null {
  const destinations =
    index.get(fragment) ?? [];

  if (destinations.length !== 1) {
    return null;
  }

  return destinations[0] ?? null;
}

export function buildRepairedReference(
  sourceFile: string,
  destination: AnchorDestination
): string {
  const encodedFragment = encodeURIComponent(
    destination.fragment
  );

  // A link within the same document only
  // requires the destination fragment.
  if (sourceFile === destination.filename) {
    return `#${encodedFragment}`;
  }

  const relativePath = path.posix.relative(
    path.posix.dirname(sourceFile),
    destination.filename
  );

  const encodedPath = relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  return `${encodedPath}#${encodedFragment}`;
}

export async function repairLegacyReferences(
  originalZip: JSZip,
  translatedZip: JSZip
): Promise<ReferenceRepairResult> {
  const result: ReferenceRepairResult = {
    repaired: [],
    unresolved: [],
  };

  const translatedReferences =
    await detectLegacyReferences(translatedZip);

  // Avoid unnecessary processing when there
  // are no potentially repairable references.
  if (translatedReferences.length === 0) {
    return result;
  }

  const originalReferences =
    await detectLegacyReferences(originalZip);

  const originalIndex =
    await buildAnchorIndex(originalZip);

  const translatedIndex =
    await buildAnchorIndex(translatedZip);

  const processed = new Set<string>();

  for (const reference of translatedReferences) {
    const {
      sourceFile,
      originalReference,
      fragment,
    } = reference;

    // Process identical hyperlinks within
    // the same document together.
    const key = JSON.stringify([
      sourceFile,
      originalReference,
    ]);

    if (processed.has(key)) {
      continue;
    }

    processed.add(key);

    function unresolved(reason: string): void {
      result.unresolved.push({
        sourceFile,
        originalReference,
        reason,
      });
    }

    // Confirm the broken reference existed
    // before translation.
    const existedInOriginal =
      originalReferences.some(
        (candidate) =>
          candidate.sourceFile === sourceFile &&
          candidate.originalReference ===
            originalReference
      );

    if (!existedInOriginal) {
      unresolved(
        "Broken reference was not present in the original EPUB."
      );
      continue;
    }

    // Find an unambiguous destination in
    // both versions of the EPUB.
    const originalDestination =
      findUniqueAnchor(originalIndex, fragment);

    const translatedDestination =
      findUniqueAnchor(translatedIndex, fragment);

    if (
      !originalDestination ||
      !translatedDestination
    ) {
      unresolved(
        "Destination anchor is missing or ambiguous."
      );
      continue;
    }

    if (
      originalDestination.filename !==
      translatedDestination.filename
    ) {
      unresolved(
        "Destination anchor changed during translation."
      );
      continue;
    }

    const originalFile =
      originalZip.file(sourceFile);

    const translatedFile =
      translatedZip.file(sourceFile);

    if (!originalFile || !translatedFile) {
      unresolved("Source document is missing.");
      continue;
    }

    try {
      // Remove a leading BOM before XML parsing.
      const originalXhtml = (
        await originalFile.async("string")
      ).replace(/^\uFEFF/, "");

      const translatedXhtml = (
        await translatedFile.async("string")
      ).replace(/^\uFEFF/, "");

      SyntaxValidator.validate(originalXhtml);
      SyntaxValidator.validate(translatedXhtml);

      const originalDoc = cheerio.load(
        originalXhtml,
        { xmlMode: true }
      );

      const translatedDoc = cheerio.load(
        translatedXhtml,
        { xmlMode: true }
      );

      // Only repair hyperlinks. Never modify
      // image sources or stylesheet references.
      const originalLinks = originalDoc(
        "a[href]"
      ).filter((_index, element) =>
        originalDoc(element)
          .attr("href")
          ?.trim() === originalReference
      );

      const translatedLinks = translatedDoc(
        "a[href]"
      ).filter((_index, element) =>
        translatedDoc(element)
          .attr("href")
          ?.trim() === originalReference
      );

      if (
        originalLinks.length === 0 ||
        originalLinks.length !==
          translatedLinks.length
      ) {
        unresolved(
          "Hyperlink occurrences do not match the original EPUB."
        );
        continue;
      }

      const repairedReference =
        buildRepairedReference(
          sourceFile,
          translatedDestination
        );

      translatedLinks.attr(
        "href",
        repairedReference
      );

      const repairedXhtml =
        translatedDoc.xml();

      // Never save a repair that introduces
      // invalid XHTML.
      SyntaxValidator.validate(repairedXhtml);

      translatedZip.file(
        sourceFile,
        repairedXhtml
      );

      result.repaired.push({
        sourceFile,
        originalReference,
        repairedReference,
        destinationFile:
          translatedDestination.filename,
        fragment,
        occurrences: translatedLinks.length,
      });
    } catch (error) {
      unresolved(
        error instanceof Error
          ? error.message
          : String(error)
      );
    }
  }

  return result;
}
