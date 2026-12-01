import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  inspectEpubNoteIntegrity,
} from "../services/epubNoteIntegrityService.js";
import {
  assertEpubReferences,
  EpubReferenceValidationError,
} from "../services/epubReferenceValidationService.js";

function xhtml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"
 xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Test</title></head><body>${body}</body></html>`;
}

function sourceEpub3(): JSZip {
  const zip = new JSZip();
  zip.file("OEBPS/Text/chap.xhtml", xhtml(`
  <p id="p1">The light went out<a id="ref1" href="notes.xhtml#fn1"
    epub:type="noteref" role="doc-noteref">1</a>.</p>
  <p>The second story<a id="ref2" href="notes.xhtml#fn2"
    epub:type="noteref">2</a>.</p>`));
  zip.file("OEBPS/Text/notes.xhtml", xhtml(`
  <section epub:type="endnotes" role="doc-endnotes">
    <aside id="fn1" epub:type="endnote" role="doc-endnote">
      <p>Historical detail. <a href="chap.xhtml#ref1"
         epub:type="backlink">Return</a></p>
    </aside>
    <aside id="fn2" epub:type="endnote">
      <p>Second note. <a href="chap.xhtml#ref2">Back</a></p>
    </aside>
  </section>`));
  return zip;
}

function sourceEpub2(): JSZip {
  const zip = new JSZip();
  zip.file("OEBPS/Text/chap.html", xhtml(`
    <p id="paragraph">A fact<a id="ref1" href="footnotes.html#fn1">1</a>.</p>`));
  zip.file("OEBPS/Text/footnotes.html", xhtml(`
    <p><a name="fn1"/>The note <a href="chap.html#ref1">Back</a>.</p>`));
  return zip;
}

async function check(original: JSZip, output: JSZip) {
  return inspectEpubNoteIntegrity(original, output);
}

test("accepts unchanged EPUB 3 note references and backlinks", async () => {
  const source = sourceEpub3();
  assert.deepEqual(await check(source, sourceEpub3()), []);
});

test("allows translation of note prose and visible link labels", async () => {
  const original = sourceEpub3();
  const translated = sourceEpub3();
  const text = await translated.file("OEBPS/Text/notes.xhtml")!.async("string");
  translated.file("OEBPS/Text/notes.xhtml", text
    .replace("Historical detail.", "Détail historique.")
    .replace("Return</a>", "Retour</a>"));
  assert.deepEqual(await check(original, translated), []);
});

test("detects changed note destinations even when target exists", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/chap.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace('href="notes.xhtml#fn1"', 'href="notes.xhtml#fn2"'));
  const issues = await check(source, output);
  assert.ok(issues.some((item) => item.reference === "notes.xhtml#fn1"));
  assert.ok(issues.some((item) => item.reference === "notes.xhtml#fn2"));
});

test("detects missing EPUB 3 noteref links", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/chap.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace(/<a id="ref1"[\s\S]*?<\/a>/, "1"));
  assert.ok((await check(source, output)).length > 0);
});

test("detects changed backlink destinations", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/notes.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace('href="chap.xhtml#ref1"', 'href="chap.xhtml#ref2"'));
  const issues = await check(source, output);
  assert.ok(issues.some((item) => item.reference === "chap.xhtml#ref1"));
});

test("detects changed note container IDs", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/notes.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace('id="fn1"', 'id="different-note"'));
  assert.ok((await check(source, output)).length > 0);
});

test("detects lost footnote or endnote semantics", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/notes.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace('epub:type="endnote" role="doc-endnote"', 'role="doc-endnote"'));
  assert.ok((await check(source, output)).length > 0);
});

test("supports legacy EPUB 2 named anchors and backlinks", async () => {
  assert.deepEqual(await check(sourceEpub2(), sourceEpub2()), []);
});

test("detects changed EPUB 2 note links", async () => {
  const source = sourceEpub2();
  const output = sourceEpub2();
  const p = "OEBPS/Text/chap.html";
  output.file(p, (await output.file(p)!.async("string"))
    .replace("footnotes.html#fn1", "footnotes.html#fn2"));
  assert.ok((await check(source, output)).length > 0);
});

test("detects changed EPUB 2 named anchors", async () => {
  const source = sourceEpub2();
  const output = sourceEpub2();
  const p = "OEBPS/Text/footnotes.html";
  output.file(p, (await output.file(p)!.async("string"))
    .replace('name="fn1"', 'name="fn2"'));
  assert.ok((await check(source, output)).length > 0);
});

test("allows changes to unrelated normal prose and hyperlinks", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/chap.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace("The light went out", "La lumière s'éteignit")
    .replace("</body>", '<a href="https://example.org">Website</a></body>'));
  assert.deepEqual(await check(source, output), []);
});

test("detects duplicate note references even when original remains", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/chap.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace("</body>", '<a href="notes.xhtml#fn1" epub:type="noteref">1</a></body>'));
  assert.ok((await check(source, output)).length > 0);
});

test("reports deleted notes XHTML files", async () => {
  const source = sourceEpub3();
  const output = sourceEpub3();
  output.remove("OEBPS/Text/notes.xhtml");
  assert.ok((await check(source, output)).length > 0);
});

test("integrated validator reports a retargeted but valid note link", async () => {
  const original = sourceEpub3();
  const output = sourceEpub3();
  const p = "OEBPS/Text/chap.xhtml";
  output.file(p, (await output.file(p)!.async("string"))
    .replace('href="notes.xhtml#fn1"', 'href="notes.xhtml#fn2"'));
  const originalBuffer = await original.generateAsync({ type: "nodebuffer" });
  const outputBuffer = await output.generateAsync({ type: "nodebuffer" });

  // Ordinary validation alone sees a valid #fn2 destination.
  const ordinary = await assertEpubReferences(outputBuffer);
  assert.equal(ordinary.totalIssues, 0);
  await assert.rejects(
    () => assertEpubReferences(outputBuffer, originalBuffer),
    (error: unknown) =>
      error instanceof EpubReferenceValidationError &&
      error.report.issues.some((issue) =>
        issue.kind === "modified_note_reference"
      )
  );
});
