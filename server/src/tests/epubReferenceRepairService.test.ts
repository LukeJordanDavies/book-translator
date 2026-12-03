import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";

import {
  buildAnchorIndex,
  findUniqueAnchor,
  buildRepairedReference,
  repairLegacyReferences,
} from "../services/epubReferenceRepairService.js";

test("indexes standard and legacy anchors", async () => {
  const zip = new JSZip();

  zip.file(
    "chapter1.xhtml",
    `<html>
      <head><title>Chapter One</title></head>
      <body>
        <p id="Introduction">Introduction</p>

        <a name="Caracole" id="Caracole">
          <img src="image006.jpg"/>
        </a>

        <p xml:id="Conclusion">Conclusion</p>
      </body>
    </html>`
  );

  const index = await buildAnchorIndex(zip);

  assert.deepEqual(
    findUniqueAnchor(index, "Introduction"),
    {
      filename: "chapter1.xhtml",
      fragment: "Introduction",
    }
  );

  assert.deepEqual(
    findUniqueAnchor(index, "Caracole"),
    {
      filename: "chapter1.xhtml",
      fragment: "Caracole",
    }
  );

  assert.deepEqual(
    findUniqueAnchor(index, "Conclusion"),
    {
      filename: "chapter1.xhtml",
      fragment: "Conclusion",
    }
  );

  assert.equal(
    index.get("Caracole")?.length,
    1
  );
});

test("returns null for a missing anchor", async () => {
  const zip = new JSZip();

  const index = await buildAnchorIndex(zip);

  assert.equal(
    findUniqueAnchor(index, "Missing"),
    null
  );
});

test("rejects ambiguous anchors across documents", async () => {
  const zip = new JSZip();

  zip.file(
    "chapter1.xhtml",
    `<html>
      <body>
        <p id="Introduction">One</p>
      </body>
    </html>`
  );

  zip.file(
    "chapter2.xhtml",
    `<html>
      <body>
        <p id="Introduction">Two</p>
      </body>
    </html>`
  );

  const index = await buildAnchorIndex(zip);

  assert.equal(
    index.get("Introduction")?.length,
    2
  );

  assert.equal(
    findUniqueAnchor(index, "Introduction"),
    null
  );
});

test("rejects duplicate anchors within one document", async () => {
  const zip = new JSZip();

  zip.file(
    "chapter1.xhtml",
    `<html>
      <body>
        <p id="Duplicate">One</p>
        <p id="Duplicate">Two</p>
      </body>
    </html>`
  );

  const index = await buildAnchorIndex(zip);

  assert.equal(
    findUniqueAnchor(index, "Duplicate"),
    null
  );
});

test("constructs relative hyperlinks", () => {
  assert.equal(
    buildRepairedReference(
      "OEBPS/chapters/chapter1.xhtml",
      {
        filename: "OEBPS/Chapter Two.xhtml",
        fragment: "Caracole",
      }
    ),
    "../Chapter%20Two.xhtml#Caracole"
  );

  assert.equal(
    buildRepairedReference(
      "chapter1.xhtml",
      {
        filename: "chapter1.xhtml",
        fragment: "Introduction",
      }
    ),
    "#Introduction"
  );
});

test("repairs an inherited legacy Word hyperlink", async () => {
  const originalZip = new JSZip();

  originalZip.file(
    "chapter1.html",
    `<html>
      <head><title>Chapter One</title></head>
      <body>
        <p>
          <a href="../book.doc#Caracole">
            See Caracole
          </a>
        </p>
      </body>
    </html>`
  );

  originalZip.file(
    "chapter2.html",
    `<html>
      <head><title>Chapter Two</title></head>
      <body>
        <a id="Caracole" name="Caracole">
          Destination
        </a>
      </body>
    </html>`
  );

  const translatedZip = await JSZip.loadAsync(
    await originalZip.generateAsync({
      type: "nodebuffer",
    })
  );

  const result = await repairLegacyReferences(
    originalZip,
    translatedZip
  );

  assert.equal(result.repaired.length, 1);
  assert.equal(result.unresolved.length, 0);

  assert.equal(
    result.repaired[0]?.repairedReference,
    "chapter2.html#Caracole"
  );

  const repairedXhtml = await translatedZip
    .file("chapter1.html")!
    .async("string");

  assert.ok(
    repairedXhtml.includes(
      'href="chapter2.html#Caracole"'
    )
  );

  // Confirm the original EPUB remains unchanged.
  const originalXhtml = await originalZip
    .file("chapter1.html")!
    .async("string");

  assert.ok(
    originalXhtml.includes(
      'href="../book.doc#Caracole"'
    )
  );
});

test("does not repair ambiguous legacy references", async () => {
  const originalZip = new JSZip();

  originalZip.file(
    "chapter1.html",
    `<html>
      <head><title>Chapter One</title></head>
      <body>
        <a href="../book.doc#Caracole">
          See Caracole
        </a>
      </body>
    </html>`
  );

  for (const filename of [
    "chapter2.html",
    "chapter3.html",
  ]) {
    originalZip.file(
      filename,
      `<html>
        <head><title>Chapter</title></head>
        <body>
          <p id="Caracole">Destination</p>
        </body>
      </html>`
    );
  }

  const translatedZip = await JSZip.loadAsync(
    await originalZip.generateAsync({
      type: "nodebuffer",
    })
  );

  const result = await repairLegacyReferences(
    originalZip,
    translatedZip
  );

  assert.equal(result.repaired.length, 0);
  assert.equal(result.unresolved.length, 1);

  assert.match(
    result.unresolved[0]?.reason ?? "",
    /missing or ambiguous/
  );

  const xhtml = await translatedZip
    .file("chapter1.html")!
    .async("string");

  assert.ok(
    xhtml.includes(
      'href="../book.doc#Caracole"'
    )
  );
});
