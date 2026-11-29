/**
 * Advisory checks that compare translated passages across multiple chapters.
 * No database access, API calls or automatic translation changes.
 */
export interface BookWideConsistencyBlock {
  blockId: number;
  chapterId: number;
  chapterTitle: string;
  blockType: string;
  sourceText: string;
  translatedText: string | null;
}

export interface BookWideGlossaryTerm {
  id: number;
  sourceTerm: string;
  translatedTerm: string;
  category: "character" | "place" | "term";
}

export interface BookWideConsistencyFinding {
  blockId: number;
  message: string;
}

const MARKER = /\[\[(?:OPEN|CLOSE|SELF)_\d+\]\]/gu;

function normalise(value: string): string {
  return value
    .normalize("NFC")
    .replace(MARKER, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholeTerm(text: string, term: string): boolean {
  if (!term.trim()) return false;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegExp(term.trim())}(?![\\p{L}\\p{N}_])`,
    "iu"
  );
  return pattern.test(text.normalize("NFC").replace(MARKER, ""));
}

type TranslatedBlock = BookWideConsistencyBlock & { translatedText: string };

function translated(block: BookWideConsistencyBlock): block is TranslatedBlock {
  return typeof block.translatedText === "string" && block.translatedText.trim().length > 0;
}

function short(value: string): string {
  const compact = value.replace(/\s+/gu, " ").trim();
  return compact.length <= 80 ? compact : `${compact.slice(0, 77)}…`;
}

/**
 * Reports cross-chapter patterns, rather than claiming a translation is wrong.
 * A glossary variation requires evidence that the preferred translation is
 * used in one chapter but missing from another. Repeated headings are compared
 * only when the same source heading appears in multiple chapters.
 */
export function findBookWideConsistencyIssues(
  blocks: readonly BookWideConsistencyBlock[],
  glossary: readonly BookWideGlossaryTerm[]
): BookWideConsistencyFinding[] {
  const complete = blocks.filter(translated);
  const findings: BookWideConsistencyFinding[] = [];

  for (const term of glossary) {
    if (!term.sourceTerm.trim() || !term.translatedTerm.trim()) continue;
    const usages = complete.filter((block) =>
      hasWholeTerm(block.sourceText, term.sourceTerm)
    );
    if (new Set(usages.map((block) => block.chapterId)).size < 2) continue;

    const correct = usages.filter((block) =>
      hasWholeTerm(block.translatedText, term.translatedTerm)
    );
    const differing = usages.filter((block) =>
      !hasWholeTerm(block.translatedText, term.translatedTerm)
    );
    if (correct.length === 0 || differing.length === 0) continue;

    const goodChapters = [...new Set(correct.map((block) => block.chapterTitle))];
    const warnedChapters = new Set<number>();
    for (const block of differing) {
      // Existing single-block glossary checks already catch each instance.
      // Add only one extra cross-chapter warning per chapter and term.
      if (warnedChapters.has(block.chapterId)) continue;
      warnedChapters.add(block.chapterId);
      findings.push({
        blockId: block.blockId,
        message:
          `Across chapters, “${short(term.sourceTerm)}” has the glossary ` +
          `translation “${short(term.translatedTerm)}” in ` +
          `${goodChapters.slice(0, 2).join(" / ")}, but that preferred wording ` +
          `was not found here. Check whether the variation is intentional.`,
      });
    }
  }

  const bySource = new Map<string, TranslatedBlock[]>();
  for (const block of complete) {
    if (block.blockType !== "heading") continue;
    const key = normalise(block.sourceText);
    if (key.length < 4) continue;
    const group = bySource.get(key) ?? [];
    group.push(block);
    bySource.set(key, group);
  }

  for (const group of bySource.values()) {
    if (new Set(group.map((block) => block.chapterId)).size < 2) continue;
    const byTarget = new Map<string, TranslatedBlock[]>();
    for (const block of group) {
      const key = normalise(block.translatedText);
      const variant = byTarget.get(key) ?? [];
      variant.push(block);
      byTarget.set(key, variant);
    }
    if (byTarget.size < 2) continue;

    // Choose a stable reference: most commonly used translation; earliest
    // block wins a tie. This is not a claim that the reference is correct.
    const variants = [...byTarget.values()].sort(
      (a, b) => b.length - a.length || a[0].blockId - b[0].blockId
    );
    const reference = variants[0][0];
    const descriptions = variants.map(
      (variant) => `“${short(variant[0].translatedText)}” (${variant[0].chapterTitle})`
    );
    for (const variant of variants.slice(1)) {
      findings.push({
        blockId: variant[0].blockId,
        message:
          `The source heading “${short(reference.sourceText)}” is translated ` +
          `differently across chapters: ${descriptions.join("; ")}. ` +
          `Check whether these differences are deliberate.`,
      });
    }
  }

  return findings.sort(
    (a, b) => a.blockId - b.blockId || a.message.localeCompare(b.message)
  );
}
