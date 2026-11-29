import test from "node:test";
import assert from "node:assert/strict";

import {
  findBookWideConsistencyIssues,
  type BookWideConsistencyBlock,
  type BookWideGlossaryTerm,
} from "../services/bookWideConsistencyService.js";

const vale: BookWideGlossaryTerm = {
  id: 7,
  sourceTerm: "The Silver Vale",
  translatedTerm: "Le Val Argenté",
  category: "place",
};

function block(
  id: number,
  chapterId: number,
  source: string,
  translated: string | null,
  blockType = "paragraph"
): BookWideConsistencyBlock {
  return {
    blockId: id,
    chapterId,
    chapterTitle: `Chapter ${chapterId}`,
    blockType,
    sourceText: source,
    translatedText: translated,
  };
}

test("reports a glossary variant across chapters", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Silver Vale was quiet.", "Le Val Argenté était calme."),
    block(2, 2, "They entered The Silver Vale.", "Ils entrèrent dans la Vallée Argentée."),
  ], [vale]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].blockId, 2);
  assert.match(findings[0].message, /Le Val Argenté/);
});

test("does not warn if every chapter uses the preferred term", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Silver Vale was quiet.", "Le Val Argenté était calme."),
    block(2, 2, "They entered The Silver Vale.", "Ils entrèrent dans le Val Argenté."),
  ], [vale]);
  assert.deepEqual(findings, []);
});

test("does not invent cross-chapter evidence if all translations differ", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Silver Vale was quiet.", "La Vallée Argentée était calme."),
    block(2, 2, "They entered The Silver Vale.", "Ils entrèrent dans la Vallée Argentée."),
  ], [vale]);
  assert.deepEqual(findings, []);
});

test("requires evidence from at least two distinct chapters", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Silver Vale was quiet.", "Le Val Argenté était calme."),
    block(2, 1, "The Silver Vale was nearby.", "La Vallée Argentée était proche."),
  ], [vale]);
  assert.deepEqual(findings, []);
});

test("uses whole-term matching, not fragments inside longer words", () => {
  const rowan: BookWideGlossaryTerm = {
    id: 8,
    sourceTerm: "Rowan",
    translatedTerm: "Rohan",
    category: "character",
  };
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "Rowan arrived.", "Rohan arriva."),
    block(2, 2, "Rowanwood grew here.", "Le bois de Rowanwood poussait ici."),
  ], [rowan]);
  assert.deepEqual(findings, []);
});

test("recognises source terms separated by formatting markers", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Silver Vale glowed.", "Le Val Argenté brillait."),
    block(2, 2, "The [[OPEN_1]]Silver[[CLOSE_1]] Vale fell silent.", "La Vallée Argentée devint silencieuse."),
  ], [vale]);
  assert.equal(findings.length, 1);
});

test("ignores untranslated blocks when comparing versions", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Silver Vale glowed.", "Le Val Argenté brillait."),
    block(2, 2, "The Silver Vale was quiet.", null),
  ], [vale]);
  assert.deepEqual(findings, []);
});

test("reports at most one glossary variation per chapter and term", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Silver Vale glowed.", "Le Val Argenté brillait."),
    block(2, 2, "The Silver Vale darkened.", "La Vallée Argentée s'assombrit."),
    block(3, 2, "The Silver Vale was silent.", "La Vallée Argentée était silencieuse."),
  ], [vale]);
  assert.deepEqual(findings.map((item) => item.blockId), [2]);
});

test("detects different translations of repeated headings across chapters", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Departure", "Le Départ", "heading"),
    block(2, 2, "The Departure", "Le Grand Départ", "heading"),
  ], []);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].blockId, 2);
  assert.match(findings[0].message, /Le Grand Départ/);
});

test("accepts consistent repeated headings", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Departure", "Le Départ", "heading"),
    block(2, 2, "the departure", "le départ", "heading"),
  ], []);
  assert.deepEqual(findings, []);
});

test("does not compare different headings or ordinary paragraphs as headings", () => {
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "The Departure", "Le Départ", "heading"),
    block(2, 2, "The Arrival", "L'Arrivée", "heading"),
    block(3, 3, "The Departure", "Le Grand Départ", "paragraph"),
  ], []);
  assert.deepEqual(findings, []);
});

test("does not confuse formatting-marker numbers with glossary terms", () => {
  const number: BookWideGlossaryTerm = {
    id: 9,
    sourceTerm: "42",
    translatedTerm: "quarante-deux",
    category: "term",
  };
  const findings = findBookWideConsistencyIssues([
    block(1, 1, "42 days passed.", "quarante-deux jours passèrent."),
    block(2, 2, "[[OPEN_42]]The day passed.[[CLOSE_42]]", "Le jour passa."),
  ], [number]);
  assert.deepEqual(findings, []);
});
