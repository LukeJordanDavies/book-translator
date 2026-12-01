import type { CheerioAPI } from "cheerio";
import type { Element } from "domhandler";

/**
 * Eligible text-bearing elements. Wrappers with eligible descendants
 * are skipped so the same passage is never translated twice.
 */
export const TRANSLATABLE_XHTML_SELECTOR = [
  "h1", "h2", "h3", "h4", "h5", "h6", "p",
  "blockquote", "li", "dt", "dd", "th", "td", "caption", "div", "figcaption",
].join(", ");

const TRANSLATABLE_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p",
  "blockquote", "li", "dt", "dd", "th", "td", "caption", "div", "figcaption",
]);

// These elements introduce block-level layout or separate content.
// A parent with such descendants must not be translated as one flat
// string, even if those descendants aren't themselves eligible blocks.
const STRUCTURAL_DESCENDANTS = [
  "h1", "h2", "h3", "h4", "h5", "h6", "p",
  "blockquote", "li", "dt", "dd", "th", "td", "caption", "div",
  "ul", "ol", "dl", "table", "thead", "tbody", "tfoot", "tr",
  "section", "article", "aside", "figure", "figcaption", "pre",
].join(", ");

/**
 * True for an independently translatable XHTML element.
 * The element's own tag/attributes are preserved by the EPUB exporter;
 * only its inner XHTML is sent to the existing formatter.
 *
 * Does not attempt to translate mixed block-level containers, since
 * doing so could duplicate or flatten nested paragraphs and tables.
 */
export function isTranslatableXhtmlElement(
  $: CheerioAPI,
  element: Element
): boolean {
  const tag = element.name.toLowerCase();

  if (!TRANSLATABLE_TAGS.has(tag)) {
    return false;
  }

  if (!$(element).text().trim()) {
    return false;
  }

  // Headings and paragraphs were already supported by the extractor.
  if (/^h[1-6]$/.test(tag) || tag === "p") {
    return true;
  }

  // For newly supported containers, translate only text whose nested
  // structure is inline. Nested block elements will be considered
  // separately by the extractor, where supported.
  const nestedBlocks = $(element)
    .find(STRUCTURAL_DESCENDANTS)
    .toArray();

  return !nestedBlocks.some((node) =>
    $(node).text().trim().length > 0
  );
}
