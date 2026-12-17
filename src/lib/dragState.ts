export type WorkspaceDragItem =
  | { kind: "tab"; tabId: string; title: string }
  | { kind: "sidebar-profile"; profileId: string; name: string }
  | null;

let currentDrag: WorkspaceDragItem = null;

export function setWorkspaceDrag(item: WorkspaceDragItem): void {
  currentDrag = item;
}

export function getWorkspaceDrag(): WorkspaceDragItem {
  return currentDrag;
}
