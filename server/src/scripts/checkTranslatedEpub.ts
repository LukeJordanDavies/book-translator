/**
 * Compare an exported translation to one source fixture.
 * Usage from server/:
 * npx tsx src/scripts/checkTranslatedEpub.ts <fixture-id> <translated.epub> <target-language>
 * Example:
 * npx tsx src/scripts/checkTranslatedEpub.ts images-and-captions-epub3 ~/Downloads/translated-book.epub French
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertEpubReferences,
  EpubReferenceValidationError,
} from "../services/epubReferenceValidationService.js";

interface FixtureRecord {
  id: string;
  filename: string;
}

async function main(): Promise<void> {
  const [fixtureId, translatedPath, targetLanguage] = process.argv.slice(2);
  if (!fixtureId || !translatedPath || !targetLanguage) {
    console.error(
      "Usage: npx tsx src/scripts/checkTranslatedEpub.ts " +
      "<fixture-id> <translated.epub> <target-language>"
    );
    process.exitCode = 2;
    return;
  }

  const fixtureDir = fileURLToPath(
    new URL("../tests/fixtures/epub-compatibility/", import.meta.url)
  );
  const manifest = JSON.parse(
    readFileSync(path.join(fixtureDir, "manifest.json"), "utf8")
  ) as FixtureRecord[];
  const entry = manifest.find((item) => item.id === fixtureId);
  if (!entry) {
    console.error(`Unknown fixture '${fixtureId}'. Available: ${manifest.map((item) => item.id).join(", ")}`);
    process.exitCode = 2;
    return;
  }

  try {
    const original = readFileSync(path.join(fixtureDir, entry.filename));
    const translated = readFileSync(path.resolve(translatedPath));
    const report = await assertEpubReferences(translated, original, targetLanguage);
    console.log(
      `PASS: ${fixtureId} -> ${path.basename(translatedPath)} (${targetLanguage})`
    );
    console.log(`Checked ${report.xhtmlFilesChecked} XHTML files and ${report.localReferencesChecked} local references.`);
  } catch (error) {
    if (error instanceof EpubReferenceValidationError) {
      console.error(`FAIL: ${error.report.totalIssues} EPUB integrity issue(s):`);
      for (const issue of error.report.issues) {
        console.error(`- ${issue.kind} in ${issue.file}: ${issue.message}`);
      }
      process.exitCode = 1;
      return;
    }
    console.error("Cannot check EPUB:", error);
    process.exitCode = 1;
  }
}

void main();
