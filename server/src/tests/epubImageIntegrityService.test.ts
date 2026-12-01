import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { inspectEpubImageIntegrity } from "../services/epubImageIntegrityService.js";

const WRAP_START = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Images</title></head><body>`;
const WRAP_END = `</body></html>`;
const FILE = "OEBPS/chapter.xhtml";

async function inspect(before: string, after: string) {
  const original = new JSZip();
  const translated = new JSZip();
  original.file(FILE, WRAP_START + before + WRAP_END);
  translated.file(FILE, WRAP_START + after + WRAP_END);
  return inspectEpubImageIntegrity(original, translated);
}

const image = `<img src="images/bridge.png" alt="A stone bridge" width="320" height="200"/>`;

test("preserves an unchanged illustration and figure", async () => {
  const markup = `<figure id="f1">${image}<figcaption>Old bridge.</figcaption></figure>`;
  assert.deepEqual(await inspect(markup, markup), []);
});

test("allows captions to be translated", async () => {
  const first = `<figure>${image}<figcaption>Old bridge.</figcaption></figure>`;
  const second = `<figure>${image}<figcaption>Le vieux pont.</figcaption></figure>`;
  assert.deepEqual(await inspect(first, second), []);
});

test("allows non-empty alt text to be translated", async () => {
  const translated = image.replace("A stone bridge", "Un pont de pierre");
  assert.deepEqual(await inspect(image, translated), []);
});

test("detects a different image even when the path exists", async () => {
  const issues = await inspect(image, image.replace("bridge.png", "valley.png"));
  assert.equal(issues[0]?.kind, "modified_image_reference");
});

test("detects removed images", async () => {
  const issues = await inspect(`<p>${image}</p>`, `<p>Picture removed</p>`);
  assert.ok(issues.some((issue) => /count changed/.test(issue.message)));
});

test("detects an extra image", async () => {
  const issues = await inspect(image, image + image);
  assert.ok(issues.some((issue) => /count changed/.test(issue.message)));
});

test("detects an image moved between paragraphs", async () => {
  const issues = await inspect(
    `<p>${image}</p><p>Text</p>`,
    `<p>Text</p><p>${image}</p>`
  );
  assert.ok(issues.some((issue) => /moved/.test(issue.message)));
});

test("detects changed image dimensions", async () => {
  const issues = await inspect(image, image.replace('width="320"', 'width="100"'));
  assert.ok(issues.length > 0);
});

test("detects removed alternative text", async () => {
  const issues = await inspect(image, image.replace(' alt="A stone bridge"', ""));
  assert.ok(issues.some((issue) => /alt-text state/.test(issue.message)));
});

test("preserves the distinction between decorative and informative images", async () => {
  const original = image.replace('alt="A stone bridge"', 'alt=""');
  const issues = await inspect(original, image);
  assert.ok(issues.some((issue) => /alt-text state/.test(issue.message)));
});

test("allows a decorative image to stay decorative", async () => {
  const decorative = image.replace('alt="A stone bridge"', 'alt=""');
  assert.deepEqual(await inspect(decorative, decorative), []);
});

test("detects broken SVG image references", async () => {
  const original = `<svg xmlns="http://www.w3.org/2000/svg"><image href="images/bridge.png"/></svg>`;
  const updated = original.replace("bridge.png", "valley.png");
  const issues = await inspect(original, updated);
  assert.equal(issues[0]?.kind, "modified_image_reference");
});

test("detects changed responsive image sources", async () => {
  const original = `<picture><source srcset="images/bridge.png"/>${image}</picture>`;
  const updated = original.replace('srcset="images/bridge.png"', 'srcset="images/valley.png"');
  assert.ok((await inspect(original, updated)).length > 0);
});

test("detects a missing image-containing XHTML document", async () => {
  const original = new JSZip();
  const translated = new JSZip();
  original.file(FILE, WRAP_START + image + WRAP_END);
  const issues = await inspectEpubImageIntegrity(original, translated);
  assert.ok(issues.some((issue) => /missing/.test(issue.message)));
});

test("does not flag different text around an unchanged inline image", async () => {
  const original = `<p>The water rose. ${image} By morning it fell.</p>`;
  const translated = `<p>L'eau montait. ${image} Au matin elle baissa.</p>`;
  assert.deepEqual(await inspect(original, translated), []);
});
