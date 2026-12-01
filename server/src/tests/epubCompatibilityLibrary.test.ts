import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import * as cheerio from "cheerio";
import { isTag } from "domhandler";

import {
  inspectEpubReferences,
  assertEpubReferences,
} from "../services/epubReferenceValidationService.js";

interface CompatibilityFixture {
  id: string;
  filename: string;
  epubVersion: "2.0" | "3.0";
  features: string[];
  minSpineItems: number;
  sha256: string;
}

const fixtureDirectory = fileURLToPath(
  new URL("./fixtures/epub-compatibility/", import.meta.url)
);

const cases = JSON.parse(
  readFileSync(path.join(fixtureDirectory, "manifest.json"), "utf8")
) as CompatibilityFixture[];

function fixtureBytes(entry: CompatibilityFixture): Buffer {
  return readFileSync(path.join(fixtureDirectory, entry.filename));
}

function localName(name: string): string {
  return name.split(":").at(-1) ?? name;
}

function metadataText($: cheerio.CheerioAPI, field: string): string {
  const node = $("metadata").first().children().toArray().find(
    (element) => isTag(element) && localName(element.name) === field
  );
  return node ? $(node).text().trim() : "";
}

function assertMimetypeHeader(bytes: Buffer): void {
  assert.equal(bytes.readUInt32LE(0), 0x04034b50, "ZIP local header");
  assert.equal(bytes.readUInt16LE(8), 0, "mimetype must be stored uncompressed");
  const filenameLength = bytes.readUInt16LE(26);
  assert.equal(
    bytes.subarray(30, 30 + filenameLength).toString("utf8"),
    "mimetype",
    "mimetype must be the first ZIP entry"
  );
}

test("fixture library has unique names and unchanged fixture hashes", () => {
  assert.equal(cases.length, 7);
  assert.equal(new Set(cases.map((item) => item.id)).size, cases.length);
  assert.equal(new Set(cases.map((item) => item.filename)).size, cases.length);

  for (const entry of cases) {
    assert.match(entry.filename, /^[a-z0-9-]+\.epub$/);
    const actualHash = createHash("sha256")
      .update(fixtureBytes(entry)).digest("hex");
    assert.equal(actualHash, entry.sha256, `${entry.id}: source fixture changed`);
  }
});

test("fixture library covers both EPUB versions and all milestone features", () => {
  const versions = new Set(cases.map((entry) => entry.epubVersion));
  assert.deepEqual([...versions].sort(), ["2.0", "3.0"]);

  const features = new Set(cases.flatMap((entry) => entry.features));
  for (const required of [
    "notes", "complex", "images", "captions", "navigation", "literary",
  ]) {
    assert.ok(features.has(required), `Missing ${required} coverage`);
  }
});

for (const entry of cases) {
  test(`${entry.id}: valid package, spine, metadata and expected content`, async () => {
    const bytes = fixtureBytes(entry);
    assertMimetypeHeader(bytes);

    const archive = await JSZip.loadAsync(bytes);
    assert.equal(await archive.file("mimetype")?.async("string"), "application/epub+zip");
    const containerXml = await archive.file("META-INF/container.xml")?.async("string");
    assert.ok(containerXml, "Missing META-INF/container.xml");
    const $container = cheerio.load(containerXml, { xmlMode: true });
    const opfPath = $container("rootfile").first().attr("full-path");
    assert.ok(opfPath, "No OPF package declared");
    const opfXml = await archive.file(opfPath)?.async("string");
    assert.ok(opfXml, `OPF not found: ${opfPath}`);

    const $opf = cheerio.load(opfXml, { xmlMode: true });
    assert.equal($opf("package").first().attr("version"), entry.epubVersion);
    assert.ok(metadataText($opf, "title"), "Missing title");
    assert.ok(metadataText($opf, "language"), "Missing language");
    assert.ok(metadataText($opf, "identifier"), "Missing identifier");

    const manifest = $opf("manifest > item").toArray();
    const ids = new Set(manifest.map((node) => $opf(node).attr("id")));
    assert.equal(ids.size, manifest.length, "Duplicate manifest IDs");
    for (const item of manifest) {
      const href = $opf(item).attr("href");
      assert.ok(href, "Manifest item missing href");
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(opfPath), decodeURIComponent(href.split("#")[0]))
      );
      assert.ok(!resolved.startsWith("../"), "Manifest path escapes the EPUB");
      assert.ok(archive.file(resolved), `Missing manifest resource: ${resolved}`);
    }

    const spine = $opf("spine > itemref").toArray();
    assert.ok(spine.length >= entry.minSpineItems, "Too few readable spine entries");
    for (const item of spine) {
      assert.ok(ids.has($opf(item).attr("idref")), "Spine references a missing manifest ID");
    }

    if (entry.epubVersion === "3.0") {
      assert.ok(
        manifest.some((item) => ($opf(item).attr("properties") ?? "").split(/\s+/).includes("nav")),
        "EPUB 3 navigation document missing"
      );
    } else {
      const tocId = $opf("spine").attr("toc");
      assert.ok(tocId && ids.has(tocId), "EPUB 2 NCX navigation missing");
    }

    const xhtmlFiles = Object.keys(archive.files).filter(
      (name) => /\.(?:xhtml|html|htm)$/i.test(name)
    );
    const allXhtml = (await Promise.all(
      xhtmlFiles.map((name) => archive.file(name)!.async("string"))
    )).join("\n");

    if (entry.features.includes("notes")) {
      assert.match(allXhtml, /(?:footnotes?|endnotes?|noteref)/i);
      assert.match(allXhtml, /href=/i);
    }
    if (entry.features.includes("complex")) {
      assert.match(allXhtml, /<blockquote\b/i);
      assert.match(allXhtml, /<table\b/i);
    }
    if (entry.features.includes("images")) {
      assert.match(allXhtml, /<img\b/i);
    }
    if (entry.features.includes("captions")) {
      assert.match(allXhtml, /<figcaption\b/i);
    }
  });

  test(`${entry.id}: existing EPUB reference and integrity checks succeed`, async () => {
    const bytes = fixtureBytes(entry);
    const archive = await JSZip.loadAsync(bytes);
    const report = await inspectEpubReferences(archive);
    assert.equal(report.totalIssues, 0, JSON.stringify(report.issues, null, 2));

    // Passing the same original and output validates that the
    // note and image comparisons accept an unchanged EPUB.
    // Navigation/metadata language translation is tested separately
    // in the milestone 14 step 4 regression tests.
    const combined = await assertEpubReferences(bytes, bytes);
    assert.equal(combined.totalIssues, 0);
  });
}
