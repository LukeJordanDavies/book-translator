import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import * as cheerio from "cheerio";
import { isTag } from "domhandler";

import { extractEpub } from "../epub/extractEpub.js";
import { prepareFormattedText, restoreFormattedHtml } from "../services/formattingService.js";
import { replaceXhtmlParagraphs } from "../services/xhtmlReplacementService.js";
import {
  isTranslatableXhtmlElement,
  TRANSLATABLE_XHTML_SELECTOR,
} from "../epub/complexXhtmlBlockService.js";

const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
<head><title>Layout Test</title></head>
<body>
  <h1>Chapter One</h1>
  <blockquote id="quoted"><p>Quoted paragraph inside a blockquote.</p></blockquote>
  <blockquote id="bare" class="citation">A standalone quotation with <em>emphasis</em>.</blockquote>
  <div class="poem"><div class="stanza"><div class="line">The lantern shone at night.</div><div class="line">And guided sailors home.</div></div></div>
  <p class="verse">First poetic line.<br/>Second poetic line.</p>
  <ol><li>First numbered item.</li><li><p>Second item in a paragraph.</p></li></ol>
  <dl><dt>Wardstone</dt><dd>A mythical protective stone.</dd></dl>
  <table id="voyages"><caption>Voyage records</caption><thead><tr><th>Year</th><th>Destination</th></tr></thead><tbody><tr><td>1847</td><td><p>The Silver Vale</p></td></tr></tbody></table>
  <p id="ordinary">Normal text with <strong>bold words</strong>.</p>
  <pre class="code">let x = 1;</pre>
</body></html>`;

async function makeEpub(content = xhtml): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", `<?xml version="1.0"?>
  <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  zip.file("OEBPS/content.opf", `<?xml version="1.0"?>
  <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">urn:test:complex-xhtml</dc:identifier><dc:title>Complex XHTML</dc:title><dc:creator>Test Author</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata>
  <manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>`);
  zip.file("OEBPS/chapter.xhtml", content);
  return zip.generateAsync({ type: "nodebuffer" });
}

async function blocks() {
  const book = await extractEpub(await makeEpub());
  assert.equal(book.chapters.length, 1);
  return book.chapters[0].blocks;
}

test("extracts direct blockquote text, preserving its inline elements", async () => {
  const result = await blocks();
  const quote = result.find((b) => b.tagName === "blockquote");
  assert.ok(quote);
  assert.match(quote.html, /<em>emphasis<\/em>/);
  assert.match(quote.elementPath, /blockquote\[2\]$/);
});

test("does not extract a wrapper and its nested paragraph twice", async () => {
  const result = await blocks();
  assert.equal(result.filter((b) => b.text.includes("Quoted paragraph")).length, 1);
  assert.equal(result.find((b) => b.text.includes("Quoted paragraph"))?.tagName, "p");
});

test("extracts individual poetry lines rather than the outer stanza", async () => {
  const result = await blocks();
  const lines = result.filter((b) => b.tagName === "div");
  assert.deepEqual(lines.map((b) => b.text), [
    "The lantern shone at night.",
    "And guided sailors home.",
  ]);
});

test("keeps br markers in a paragraph of verse", async () => {
  const result = await blocks();
  const verse = result.find((b) => b.html.includes("First poetic line."));
  assert.ok(verse);
  const prepared = prepareFormattedText(verse.html);
  assert.match(prepared.text, /\[\[SELF_1\]\]/);
  const restored = restoreFormattedHtml(
    "Première ligne.[[SELF_1]]Deuxième ligne.",
    prepared.tags
  );
  assert.equal(restored, "Première ligne.<br/>Deuxième ligne.");
});

test("extracts list text without duplicating nested paragraph content", async () => {
  const result = await blocks();
  const numbered = result.filter((b) => b.tagName === "li");
  assert.equal(numbered.length, 1);
  assert.equal(numbered[0].text, "First numbered item.");
  assert.equal(result.filter((b) => b.text.includes("Second item")).length, 1);
});

test("extracts table headers, captions, and cells", async () => {
  const result = await blocks();
  for (const value of ["Voyage records", "Year", "Destination", "1847", "The Silver Vale"]) {
    assert.equal(result.filter((b) => b.text === value).length, 1);
  }
  assert.equal(result.find((b) => b.text === "Voyage records")?.tagName, "caption");
  assert.equal(result.find((b) => b.text === "1847")?.tagName, "td");
});

test("extracts definition terms and descriptions", async () => {
  const result = await blocks();
  assert.equal(result.find((b) => b.text === "Wardstone")?.tagName, "dt");
  assert.equal(result.find((b) => b.text === "A mythical protective stone.")?.tagName, "dd");
});

test("still extracts headings and ordinary paragraphs", async () => {
  const result = await blocks();
  assert.equal(result.find((b) => b.text === "Chapter One")?.type, "heading");
  const ordinary = result.find((b) => b.text.startsWith("Normal text"));
  assert.equal(ordinary?.type, "paragraph");
  assert.match(ordinary?.html ?? "", /<strong>bold words<\/strong>/);
});

test("leaves code-like pre elements outside this translation step", async () => {
  const result = await blocks();
  assert.equal(result.some((b) => b.text.includes("let x = 1")), false);
});

test("reconstructs a list item without changing the list wrapper", async () => {
  const result = await blocks();
  const item = result.find((b) => b.text === "First numbered item.");
  assert.ok(item);
  const translated = replaceXhtmlParagraphs(xhtml, [{
    blockId: 1,
    elementPath: item.elementPath,
    originalHtml: item.html,
    translatedHtml: "Premier élément numéroté.",
  }]);
  const $ = cheerio.load(translated, { xmlMode: true });
  assert.equal($("ol > li").length, 2);
  assert.equal($("ol > li").first().text(), "Premier élément numéroté.");
  assert.equal($("ol > li").last().text(), "Second item in a paragraph.");
});

test("reconstructs table cells and preserves table attributes", async () => {
  const result = await blocks();
  const cell = result.find((b) => b.text === "1847");
  assert.ok(cell);
  const translated = replaceXhtmlParagraphs(xhtml, [{
    blockId: 2,
    elementPath: cell.elementPath,
    originalHtml: cell.html,
    translatedHtml: "1847",
  }]);
  const $ = cheerio.load(translated, { xmlMode: true });
  assert.equal($("table").attr("id"), "voyages");
  assert.equal($("table tbody tr td").length, 2);
  assert.equal($("table caption").text(), "Voyage records");
});

test("reconstructs a standalone quote while preserving its attributes", async () => {
  const result = await blocks();
  const quote = result.find((b) => b.tagName === "blockquote");
  assert.ok(quote);
  const prepared = prepareFormattedText(quote.html);
  const translatedHtml = restoreFormattedHtml(
    "Une citation autonome avec [[OPEN_1]]emphase[[CLOSE_1]].",
    prepared.tags
  );
  const translated = replaceXhtmlParagraphs(xhtml, [{
    blockId: 3,
    elementPath: quote.elementPath,
    originalHtml: quote.html,
    translatedHtml,
  }]);
  const $ = cheerio.load(translated, { xmlMode: true });
  assert.equal($("blockquote#bare").attr("class"), "citation");
  assert.equal($("blockquote#bare em").text(), "emphase");
  assert.equal($("blockquote#quoted p").text(), "Quoted paragraph inside a blockquote.");
});

test("does not select a table or nesting div as one flattened paragraph", () => {
  const $ = cheerio.load(xhtml, { xmlMode: true });
  const candidates = $("body").find(TRANSLATABLE_XHTML_SELECTOR).toArray();
  const selected = candidates.filter(isTag).filter((node) =>
    isTranslatableXhtmlElement($, node)
  );
  assert.ok(!selected.some((element) => $(element).attr("class") === "poem"));
  assert.ok(!selected.some((element) => $(element).attr("class") === "stanza"));
  assert.ok(selected.some((element) => $(element).attr("class") === "line"));
});
