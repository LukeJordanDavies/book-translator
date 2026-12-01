import type { WorkspaceView } from "../navigation/workspaceNavigation";

/** Stable unique IDs connect each view to its visible heading. */
const headingIds = {
  library: "workspace-library-title",
  translate: "workspace-translate-title",
  review: "workspace-review-title",
  quality: "workspace-quality-title",
  export: "workspace-export-title",
} as const satisfies Record<WorkspaceView, string>;

export function workspaceHeadingId(view: WorkspaceView): string {
  return headingIds[view];
}

/** Avoid stealing focus on initial render or on periodic status refreshes. */
export function shouldFocusWorkspaceHeading(
  previous: WorkspaceView | null,
  next: WorkspaceView,
): boolean {
  return previous !== null && previous !== next;
}

/** Announced only in a live region; the visible chapter controls are unchanged. */
export function describeChapterSelection(
  title: string | null,
  index: number | null,
  total: number,
): string {
  if (
    title === null || title.trim().length === 0 ||
    index === null || !Number.isInteger(index) ||
    !Number.isInteger(total) || total <= 0 ||
    index < 0 || index >= total
  ) {
    return "No chapter selected.";
  }

  return `Selected section ${index + 1} of ${total}: ${title.trim()}.`;
}
