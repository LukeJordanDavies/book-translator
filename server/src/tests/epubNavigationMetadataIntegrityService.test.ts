import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  inspectEpubNavigationMetadataIntegrity,
} from "../services/epubNavigationMetadataIntegrityService.js";

function makeBook(version: "2" | "3", language: "en" | "fr"): JSZip {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", `<?xml version="1.0"?>
    <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
      <rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`);

  const epub3 = version === "3";
  const manifest = epub3
    ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    : '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>';

  zip.file("OEBPS/book.opf", `<?xml version="1.0"?>
    <package xmlns="http://www.idpf.org/2007/opf" version="${epub3 ? "3.0" : "2.0"}" unique-identifier="pub-id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:identifier id="pub-id">urn:uuid:11111111-1111-4111-8111-111111111111</dc:identifier>
        <dc:title>Navigation Test Book</dc:title>
        <dc:creator>Example Writer</dc:creator>
        <dc:language>${language}</dc:language>
        ${epub3 ? '<meta property="dcterms:modified">2026-12-01T09:20:00Z</meta>' : ""}
      </metadata>
      <manifest>
        <item id="ch1" href="chap1.xhtml" media-type="application/xhtml+xml"/>
        <item id="ch2" href="chap2.xhtml" media-type="application/xhtml+xml"/>
        ${manifest}
      </manifest>
      <spine ${epub3 ? "" : 'toc="ncx"'}><itemref idref="ch1"/><itemref idref="ch2"/></spine>
      ${epub3 ? "" : '<guide><reference type="toc" href="chap1.xhtml#start"/></guide>'}
    </package>`);
  for (const num of [1, 2]) {
    zip.file(`OEBPS/chap${num}.xhtml`, `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${language}">
        <head><title>Chapter ${num}</title></head>
        <body><h1 id="start">${language === "fr" ? "Chapitre" : "Chapter"} ${num}</h1>
          <p>${language === "fr" ? "Le livre continue." : "The book continues."}</p></body>
      </html>`);
  }
  if (epub3) {
    zip.file("OEBPS/nav.xhtml", `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"
        lang="${language}" xml:lang="${language}">
        <head><title>Contents</title></head><body>
          <nav epub:type="toc" id="toc"><h2>${language === "fr" ? "Sommaire" : "Contents"}</h2>
            <ol><li><a href="chap1.xhtml#start">${language === "fr" ? "Chapitre" : "Chapter"} 1</a></li>
            <li><a href="chap2.xhtml#start">${language === "fr" ? "Chapitre" : "Chapter"} 2</a></li></ol>
          </nav>
        </body>
      </html>`);
  } else {
    zip.file("OEBPS/toc.ncx", `<?xml version="1.0"?>
      <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
        <head><meta name="dtb:uid" content="urn:uuid:11111111-1111-4111-8111-111111111111"/></head>
        <docTitle><text>Navigation Test Book</text></docTitle>
        <navMap>
          <navPoint id="n1" playOrder="1"><navLabel><text>${language === "fr" ? "Chapitre" : "Chapter"} 1</text></navLabel><content src="chap1.xhtml#start"/></navPoint>
          <navPoint id="n2" playOrder="2"><navLabel><text>${language === "fr" ? "Chapitre" : "Chapter"} 2</text></navLabel><content src="chap2.xhtml#start"/></navPoint>
        </navMap>
      </ncx>`);
  }
  return zip;
}

async function edit(
  zip: JSZip,
  filename: string,
  change: (xml: string) => string
): Promise<void> {
  const file = zip.file(filename);
  if (!file) throw new Error(`Missing fixture file ${filename}`);
  zip.file(filename, change(await file.async("string")));
}

async function scan(version: "2" | "3", change?: (zip: JSZip) => Promise<void>) {
  const original = makeBook(version, "en");
  const translated = makeBook(version, "fr");
  if (change) await change(translated);
  return inspectEpubNavigationMetadataIntegrity(original, translated, "French");
}

function matches(issues: Awaited<ReturnType<typeof scan>>, phrase: RegExp): boolean {
  return issues.some((issue) => phrase.test(issue.message));
}

test("accepts EPUB 3 with translated chapter labels and correct language", async () => {
  assert.deepEqual(await scan("3"), []);
});

test("accepts EPUB 2 NCX with translated chapter labels", async () => {
  assert.deepEqual(await scan("2"), []);
});

test("finds a retargeted EPUB 3 table-of-contents link", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/nav.xhtml", (xml) =>
    xml.replace('href="chap1.xhtml#start"', 'href="chap2.xhtml#start"')));
  assert.ok(matches(issues, /destinations or order changed/i));
});

test("detects a broken EPUB 3 fragment even if the destination file exists", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/nav.xhtml", (xml) =>
    xml.replace('href="chap1.xhtml#start"', 'href="chap1.xhtml#missing"')));
  assert.ok(matches(issues, /anchor is missing/i));
});

test("detects a missing EPUB 3 navigation document", async () => {
  const issues = await scan("3", async (zip) => { zip.remove("OEBPS/nav.xhtml"); });
  assert.ok(matches(issues, /navigation document is missing/i));
});

test("detects a missing EPUB 3 table-of-contents navigation type", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/nav.xhtml", (xml) =>
    xml.replace('epub:type="toc"', 'epub:type="landmarks"')));
  assert.ok(matches(issues, /table of contents is missing/i));
});

test("detects a navigation document with the wrong language", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/nav.xhtml", (xml) =>
    xml.replace('xml:lang="fr"', 'xml:lang="en"')));
  assert.ok(matches(issues, /declare fr/i));
});

test("detects incorrect OPF language", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('<dc:language>fr</dc:language>', '<dc:language>en</dc:language>')));
  assert.ok(matches(issues, /Expected publication language fr/i));
});

test("detects a broken primary identifier reference", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('unique-identifier="pub-id"', 'unique-identifier="absent"')));
  assert.ok(matches(issues, /primary publication identifier is missing/i));
});

test("detects an unexpectedly modified identifier", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('urn:uuid:11111111-1111-4111-8111-111111111111', 'urn:uuid:22222222-2222-4222-8222-222222222222')));
  assert.ok(matches(issues, /primary identifier changed/i));
});

test("detects a missing title", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('<dc:title>Navigation Test Book</dc:title>', '<dc:title/>')));
  assert.ok(matches(issues, /title is missing/i));
});

test("detects missing EPUB 3 modification metadata", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('<meta property="dcterms:modified">2026-12-01T09:20:00Z</meta>', '')));
  assert.ok(matches(issues, /last-modified timestamp/i));
});

test("allows a refreshed modification timestamp", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('2026-12-01T09:20:00Z', '2026-12-01T10:20:00Z')));
  assert.deepEqual(issues, []);
});

test("detects changed OPF manifest paths", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('href="chap1.xhtml"', 'href="wrong.xhtml"')));
  assert.ok(matches(issues, /manifest resources/i));
});

test("detects changed reading order", async () => {
  const issues = await scan("3", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('<itemref idref="ch1"/><itemref idref="ch2"/>', '<itemref idref="ch2"/><itemref idref="ch1"/>')));
  assert.ok(matches(issues, /reading order/i));
});

test("detects an NCX chapter link retargeted to another valid chapter", async () => {
  const issues = await scan("2", (zip) => edit(zip, "OEBPS/toc.ncx", (xml) =>
    xml.replace('src="chap1.xhtml#start"', 'src="chap2.xhtml#start"')));
  assert.ok(matches(issues, /NCX chapter destinations/i));
});

test("detects a missing NCX destination", async () => {
  const issues = await scan("2", (zip) => edit(zip, "OEBPS/toc.ncx", (xml) =>
    xml.replace('src="chap1.xhtml#start"', 'src="missing.xhtml#start"')));
  assert.ok(matches(issues, /target file is missing/i));
});

test("detects a missing NCX document", async () => {
  const issues = await scan("2", async (zip) => { zip.remove("OEBPS/toc.ncx"); });
  assert.ok(matches(issues, /NCX navigation file is missing/i));
});

test("detects changes to EPUB 2 guide destinations", async () => {
  const issues = await scan("2", (zip) => edit(zip, "OEBPS/book.opf", (xml) =>
    xml.replace('href="chap1.xhtml#start"', 'href="chap2.xhtml#start"')));
  assert.ok(matches(issues, /guide references changed/i));
});

test("detects a changed container OPF path", async () => {
  const issues = await scan("3", (zip) => edit(zip, "META-INF/container.xml", (xml) =>
    xml.replace('full-path="OEBPS/book.opf"', 'full-path="OEBPS/missing.opf"')));
  assert.ok(matches(issues, /OPF package paths changed/i));
});


test("detects a missing file declared in the OPF manifest", async () => {
  const issues = await scan("3", async (zip) => { zip.remove("OEBPS/chap2.xhtml"); });
  assert.ok(matches(issues, /manifest resource is missing/i));
});

test("detects an NCX identifier inconsistent with OPF metadata", async () => {
  const issues = await scan("2", (zip) => edit(zip, "OEBPS/toc.ncx", (xml) =>
    xml.replace('name="dtb:uid" content="urn:uuid:11111111-1111-4111-8111-111111111111"',
      'name="dtb:uid" content="urn:uuid:00000000-0000-4000-8000-000000000000"')));
  assert.ok(matches(issues, /NCX dtb:uid does not match/i));
});
