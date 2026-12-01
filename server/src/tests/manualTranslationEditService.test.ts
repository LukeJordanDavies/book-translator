import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import {
  createManualTranslationEditService,
  ManualTranslationEditError,
} from "../services/manualTranslationEditService.js";

const settings = {
  targetLanguage: "French",
  style: "literary" as const,
  contextMode: "previous" as const,
};

function fixture(html = "Bonjour tout le monde.") {
  const connection = new Database(":memory:");
  connection.exec(`
    CREATE TABLE translations (
      id INTEGER PRIMARY KEY,
      block_id INTEGER NOT NULL,
      target_language TEXT NOT NULL,
      style TEXT NOT NULL,
      context_mode TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      translated_html TEXT,
      is_manual_edit INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  connection.prepare(`
    INSERT INTO translations (
      id, block_id, target_language, style,
      context_mode, translated_text, translated_html
    ) VALUES (1, 17, 'French', 'literary', 'previous', ?, ?)
  `).run("Bonjour tout le monde.", html);
  const service = createManualTranslationEditService(connection);
  return { connection, service };
}

test("exposes editable plain-text parts", () => {
  const { connection, service } = fixture();
  try {
    const preview = service.getPreview(17, settings);
    assert.equal(preview.parts.length, 1);
    assert.equal(preview.parts[0].text, "Bonjour tout le monde.");
    assert.match(preview.version, /^[a-f0-9]{64}$/);
  } finally { connection.close(); }
});

test("saves a plain-text correction to both text and XHTML", () => {
  const { connection, service } = fixture();
  try {
    const before = service.getPreview(17, settings);
    const after = service.saveEdit(17, settings, before.version, [
      { index: 0, text: "Salut, tout le monde !" },
    ]);
    assert.equal(after.translatedText, "Salut, tout le monde !");
    const stored = connection.prepare("SELECT translated_text AS text, translated_html AS html FROM translations WHERE id = 1").get() as {text:string;html:string};
    assert.equal(stored.text, "Salut, tout le monde !");
    assert.equal(stored.html, "Salut, tout le monde !");
  } finally { connection.close(); }
});

test("preserves inline emphasis, link targets and image references", () => {
  const html = 'Bonjour <em>mon ami</em>. <a href="notes.xhtml#n1">Note</a><img src="images/map.png" alt="Map"/>';
  const { connection, service } = fixture(html);
  try {
    const before = service.getPreview(17, settings);
    assert.equal(before.parts.length, 4);
    const parts = before.parts.map(p => ({...p}));
    parts[1].text = "cher ami";
    parts[2].text = ". ";
    const after = service.saveEdit(17, settings, before.version, parts);
    assert.equal(after.translatedText, "Bonjour cher ami. Note");
    const saved = connection.prepare("SELECT translated_html AS html FROM translations WHERE id = 1").get() as {html:string};
    assert.match(saved.html, /<em>cher ami<\/em>/);
    assert.match(saved.html, /href="notes.xhtml#n1"/);
    assert.match(saved.html, /src="images\/map.png"/);
  } finally { connection.close(); }
});

test("escapes markup entered as ordinary text", () => {
  const { connection, service } = fixture();
  try {
    const before = service.getPreview(17, settings);
    service.saveEdit(17, settings, before.version, [
      { index: 0, text: "3 < 4 & 5 > 2" },
    ]);
    const saved = connection.prepare("SELECT translated_html AS html FROM translations WHERE id = 1").get() as {html:string};
    assert.match(saved.html, /&lt;/);
    assert.match(saved.html, /&amp;/);
    assert.doesNotMatch(saved.html, /<script>/);
  } finally { connection.close(); }
});

test("rejects a stale edit after another correction", () => {
  const { connection, service } = fixture();
  try {
    const before = service.getPreview(17, settings);
    service.saveEdit(17, settings, before.version, [{index:0,text:"First"}]);
    assert.throws(
      () => service.saveEdit(17, settings, before.version, [{index:0,text:"Second"}]),
      (error: unknown) => error instanceof ManualTranslationEditError && error.statusCode === 409
    );
  } finally { connection.close(); }
});

test("rejects attempts to remove text sections", () => {
  const { connection, service } = fixture("A <em>B</em> C");
  try {
    const preview = service.getPreview(17, settings);
    assert.throws(
      () => service.saveEdit(17, settings, preview.version, [preview.parts[0]]),
      /sections do not match/
    );
  } finally { connection.close(); }
});

test("rejects empty edits without changing saved XHTML", () => {
  const { connection, service } = fixture();
  try {
    const preview = service.getPreview(17, settings);
    assert.throws(
      () => service.saveEdit(17, settings, preview.version, [{index:0,text:" "}]),
      /Invalid text section/
    );
    assert.equal(service.getPreview(17, settings).translatedText, "Bonjour tout le monde.");
  } finally { connection.close(); }
});

test("rejects invalid part indexes", () => {
  const { connection, service } = fixture();
  try {
    const preview = service.getPreview(17, settings);
    assert.throws(
      () => service.saveEdit(17, settings, preview.version, [{index:22,text:"Salut"}]),
      /Invalid text section/
    );
  } finally { connection.close(); }
});

test("does not allow editing an incomplete translation", () => {
  const { connection, service } = fixture();
  try {
    connection.prepare("UPDATE translations SET translated_html = NULL WHERE id = 1").run();
    assert.throws(() => service.getPreview(17, settings), /no complete saved translation/);
  } finally { connection.close(); }
});

test("keeps translation settings isolated", () => {
  const { connection, service } = fixture();
  try {
    assert.throws(
      () => service.getPreview(17, { ...settings, targetLanguage: "German" }),
      /no complete saved translation/
    );
  } finally { connection.close(); }
});

test("rejects malformed stored XHTML", () => {
  const { connection, service } = fixture("<em>Bonjour");
  try {
    assert.throws(() => service.getPreview(17, settings), /invalid XHTML/);
  } finally { connection.close(); }
});
