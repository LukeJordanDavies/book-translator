import JSZip from "jszip";
import * as cheerio from "cheerio";
import { isTag, type Element } from "domhandler";
import type { EpubReferenceIssue } from "./epubReferenceValidationService.js";

const XHTML_FILE = /\.(?:xhtml|html|htm)$/i;

/** These attributes locate and lay out an image, rather than describing it. */
const IMAGE_ATTRIBUTES = [
  "src", "srcset", "href", "xlink:href",
  "width", "height", "x", "y",
  "id", "class", "style", "role",
  "aria-describedby", "aria-labelledby",
] as const;

interface ImageSnapshot {
  path: string;
  kind: string;
  reference: string;
  structure: string;
  altState: "missing" | "empty" | "descriptive" | "not-applicable";
}

function getElementPath(
  $: cheerio.CheerioAPI,
  element: Element
): string {
  const parts: string[] = [];
  let current: Element | null = element;

  while (current) {
    const parent: Element["parent"] = current.parent;
    const siblings = parent
      ? $(parent).children().toArray().filter(
          (node): node is Element =>
            isTag(node) && node.name === current!.name
        )
      : [current];
    const index = siblings.findIndex((node) => node === current) + 1;
    parts.unshift(`${current.name}[${index}]`);
    current = parent && isTag(parent) ? parent : null;
  }

  return parts.join("/");
}

function getImageSnapshots(xhtml: string): ImageSnapshot[] {
  const $ = cheerio.load(xhtml, { xmlMode: true });
  const snapshots: ImageSnapshot[] = [];

  $.root().find("*").each((_index, node) => {
    if (!isTag(node)) return;

    const tag = node.name.toLowerCase();
    const isHtmlImage = tag === "img";
    const isSvgImage =
      (tag === "image" || tag === "svg:image") &&
      $(node).parents().toArray().some(
        (parent) => isTag(parent) && parent.name.toLowerCase() === "svg"
      );
    const isPictureSource = tag === "source" &&
      $(node).parents().toArray().some(
        (parent) => isTag(parent) && parent.name.toLowerCase() === "picture"
      );

    if (!isHtmlImage && !isSvgImage && !isPictureSource) return;

    const attrs = IMAGE_ATTRIBUTES.map((name) => [
      name, $(node).attr(name) ?? null,
    ]);
    const altValue = $(node).attr("alt");
    const altState = isHtmlImage
      ? altValue === undefined
        ? "missing"
        : altValue.trim() === ""
          ? "empty"
          : "descriptive"
      : "not-applicable";

    snapshots.push({
      path: getElementPath($, node),
      kind: tag,
      reference:
        $(node).attr("src") ??
        $(node).attr("srcset") ??
        $(node).attr("href") ??
        $(node).attr("xlink:href") ??
        "",
      structure: JSON.stringify(attrs),
      altState,
    });
  });

  return snapshots;
}

/**
 * Compare source and exported EPUB image placement and resource attributes.
 * Caption prose and actual (possibly translated) alt descriptions are NOT
 * compared. An image cannot silently lose its alt-description status.
 */
export async function inspectEpubImageIntegrity(
  originalZip: JSZip,
  translatedZip: JSZip
): Promise<EpubReferenceIssue[]> {
  const issues: EpubReferenceIssue[] = [];
  const originalFiles = Object.entries(originalZip.files)
    .filter(([path, entry]) => !entry.dir && XHTML_FILE.test(path))
    .map(([path]) => path);

  for (const filename of originalFiles) {
    const original = originalZip.file(filename);
    const translated = translatedZip.file(filename);
    if (!original) continue;
    const before = getImageSnapshots(await original.async("string"));

    if (!translated) {
      if (before.length) {
        issues.push({
          kind: "modified_image_reference",
          file: filename,
          reference: filename,
          message: "The XHTML file containing images is missing from the translated EPUB.",
        });
      }
      continue;
    }

    const after = getImageSnapshots(await translated.async("string"));
    if (before.length !== after.length) {
      issues.push({
        kind: "modified_image_reference",
        file: filename,
        reference: filename,
        message: `Image element count changed from ${before.length} to ${after.length}.`,
      });
    }

    for (let i = 0; i < Math.min(before.length, after.length); i++) {
      const source = before[i];
      const result = after[i];

      if (
        source.path !== result.path ||
        source.kind !== result.kind ||
        source.structure !== result.structure
      ) {
        issues.push({
          kind: "modified_image_reference",
          file: filename,
          reference: source.reference || source.path,
          message:
            `Image ${i + 1} was moved or its structural attributes changed ` +
            `(original ${source.path}, translated ${result.path}).`,
        });
      }

      if (source.altState !== result.altState) {
        issues.push({
          kind: "modified_image_reference",
          file: filename,
          reference: source.reference || source.path,
          message:
            `Image ${i + 1} changed its alt-text state from ` +
            `${source.altState} to ${result.altState}.`,
        });
      }
    }
  }

  return issues;
}
