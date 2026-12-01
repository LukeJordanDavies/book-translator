import test from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "cheerio";
import { isTag } from "domhandler";
import {
  TRANSLATABLE_XHTML_SELECTOR,
  isTranslatableXhtmlElement,
} from "../epub/complexXhtmlBlockService.js";
import { replaceXhtmlParagraphs } from "../services/xhtmlReplacementService.js";

const XML = `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Caption</title></head>
<body><figure id="one"><img src="bridge.png" alt="Stone bridge"/>
<figcaption>The bridge near the village.</figcaption></figure></body></html>`;

function selectTextElements(document: string) {
  const $ = cheerio.load(document, { xmlMode: true });
  return $("body").find(TRANSLATABLE_XHTML_SELECTOR).toArray()
    .filter((node) => isTag(node) && isTranslatableXhtmlElement($, node))
    .map((node) => ({
      tag: isTag(node) ? node.name : "",
      text: $(node).text().trim(),
    }));
}

test("extracts plain figcaption text independently of the figure", () => {
  assert.deepEqual(selectTextElements(XML), [
    { tag: "figcaption", text: "The bridge near the village." },
  ]);
});

test("leaves nested paragraph captions for the existing p selector", () => {
  const nested = XML.replace(
    "<figcaption>The bridge near the village.</figcaption>",
    "<figcaption><p>The bridge near the village.</p></figcaption>"
  );
  assert.deepEqual(selectTextElements(nested), [
    { tag: "p", text: "The bridge near the village." },
  ]);
});

test("replaces plain caption without moving or modifying its image", () => {
  const result = replaceXhtmlParagraphs(XML, [{
    blockId: 1,
    elementPath: "html[1]/body[1]/figure[1]/figcaption[1]",
    originalHtml: "The bridge near the village.",
    translatedHtml: "Le pont près du village.",
  }]);
  const $ = cheerio.load(result, { xmlMode: true });
  assert.equal($("figcaption").text(), "Le pont près du village.");
  assert.equal($("figure img").attr("src"), "bridge.png");
  assert.equal($("figure img").attr("alt"), "Stone bridge");
});

test("preserves the figure's outer ID and caption ID", () => {
  const xhtml = XML.replace("<figcaption>", '<figcaption id="caption-one">');
  const result = replaceXhtmlParagraphs(xhtml, [{
    blockId: 1,
    elementPath: "html[1]/body[1]/figure[1]/figcaption[1]",
    originalHtml: "The bridge near the village.",
    translatedHtml: "Le pont près du village.",
  }]);
  const $ = cheerio.load(result, { xmlMode: true });
  assert.equal($("figure").attr("id"), "one");
  assert.equal($("figcaption").attr("id"), "caption-one");
});
