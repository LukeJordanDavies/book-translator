/**
 * Milestone 16, Step 1: pure navigation helpers.
 * No browser state, API requests or translation data are stored here.
 */
export const WORKSPACE_VIEWS = [
  { id: "library", label: "Library" },
  { id: "translate", label: "Translate" },
  { id: "review", label: "Review" },
  { id: "quality", label: "Quality" },
  { id: "export", label: "Export" },
] as const;

export type WorkspaceView = (typeof WORKSPACE_VIEWS)[number]["id"];

export function resolveView(
  requestedView: WorkspaceView,
  hasSelectedBook: boolean,
): WorkspaceView {
  return hasSelectedBook ? requestedView : "library";
}

export function initialChapterIndex(chapterCount: number): number | null {
  return Number.isInteger(chapterCount) && chapterCount > 0 ? 0 : null;
}

export function isValidChapterIndex(
  index: number | null,
  chapterCount: number,
): index is number {
  return (
    index !== null &&
    Number.isInteger(index) &&
    Number.isInteger(chapterCount) &&
    index >= 0 &&
    index < chapterCount
  );
}

export function adjacentChapterIndex(
  currentIndex: number | null,
  chapterCount: number,
  direction: -1 | 1,
): number | null {
  if (!isValidChapterIndex(currentIndex, chapterCount)) {
    return null;
  }

  const nextIndex = currentIndex + direction;
  return isValidChapterIndex(nextIndex, chapterCount) ? nextIndex : null;
}

export function chapterPositionLabel(
  index: number | null,
  chapterCount: number,
): string {
  return isValidChapterIndex(index, chapterCount)
    ? `Section ${index + 1} of ${chapterCount}`
    : "No section selected";
}
