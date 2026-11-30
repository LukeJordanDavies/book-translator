/**
 * A translated block is resumable as "complete" only when its
 * text AND reconstructed XHTML were successfully persisted.
 *
 * Do not consider a non-null but empty XHTML string complete.
 */
export interface SavedTranslationState {
  translated_text: string | null;
  translated_html: string | null;
}

export function isCompleteSavedTranslation(
  saved: SavedTranslationState | null | undefined
): saved is SavedTranslationState {
  return Boolean(
    saved &&
    typeof saved.translated_text === "string" &&
    saved.translated_text.trim().length > 0 &&
    typeof saved.translated_html === "string" &&
    saved.translated_html.trim().length > 0
  );
}

/**
 * Choose only incomplete blocks, retaining their original chapter order.
 * The `saved` Map must already be scoped to the correct target language,
 * style and context mode (as getFormattedChapterTranslations does).
 */
export function selectPendingChapterBlocks<T extends { id: number }>(
  blocks: readonly T[],
  saved: ReadonlyMap<number, string>,
  batchSize: number
): T[] {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new Error("batchSize must be a positive integer");
  }

  return blocks
    .filter((block) => {
      const translation = saved.get(block.id);
      return translation === undefined || translation.trim().length === 0;
    })
    .slice(0, batchSize);
}
