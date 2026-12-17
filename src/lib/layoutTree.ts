import { PaneLeaf, PaneNode, SplitDirection } from "../types";

let counter = 0;
export function createNodeId(prefix = "pane"): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function createEmptyLeaf(overrides?: Partial<PaneLeaf>): PaneLeaf {
  return {
    kind: "leaf",
    id: createNodeId("leaf"),
    profileId: null,
    connectionId: null,
    ptyId: null,
    title: "Select Server",
    status: "idle",
    errorMessage: null,
    ...overrides,
  };
}

export function createPresetLayout(paneCount: 1 | 2 | 4 | 8): PaneNode {
  if (paneCount === 1) {
    return createEmptyLeaf();
  }
  if (paneCount === 2) {
    return {
      kind: "split",
      id: createNodeId("split"),
      direction: "horizontal",
      ratio: 0.5,
      first: createEmptyLeaf(),
      second: createEmptyLeaf(),
    };
  }
  if (paneCount === 4) {
    return {
      kind: "split",
      id: createNodeId("split"),
      direction: "vertical",
      ratio: 0.5,
      first: createPresetLayout(2),
      second: createPresetLayout(2),
    };
  }
  // 8 panes: 2 rows x 4 columns
  return {
    kind: "split",
    id: createNodeId("split"),
    direction: "vertical",
    ratio: 0.5,
    first: {
      kind: "split",
      id: createNodeId("split"),
      direction: "horizontal",
      ratio: 0.5,
      first: createPresetLayout(2),
      second: createPresetLayout(2),
    },
    second: {
      kind: "split",
      id: createNodeId("split"),
      direction: "horizontal",
      ratio: 0.5,
      first: createPresetLayout(2),
      second: createPresetLayout(2),
    },
  };
}

export function collectLeaves(node?: PaneNode | null): PaneLeaf[] {
  if (!node) return [];
  if (node.kind === "leaf") return [node];
  return [...collectLeaves(node.first), ...collectLeaves(node.second)];
}

export function findLeaf(node: PaneNode | undefined, paneId: string): PaneLeaf | null {
  if (!node) return null;
  if (node.kind === "leaf") {
    return node.id === paneId ? node : null;
  }
  return findLeaf(node.first, paneId) || findLeaf(node.second, paneId);
}

export function updateLeaf(
  node: PaneNode,
  paneId: string,
  updater: (leaf: PaneLeaf) => PaneLeaf
): PaneNode {
  if (node.kind === "leaf") {
    return node.id === paneId ? updater(node) : node;
  }
  return {
    ...node,
    first: updateLeaf(node.first, paneId, updater),
    second: updateLeaf(node.second, paneId, updater),
  };
}

export function splitPaneNode(
  node: PaneNode,
  targetPaneId: string,
  direction: SplitDirection,
  newLeaf?: PaneLeaf
): { tree: PaneNode; createdLeaf: PaneLeaf } {
  const leafToInsert = newLeaf ?? createEmptyLeaf();
  function walk(curr: PaneNode): PaneNode {
    if (curr.kind === "leaf") {
      if (curr.id === targetPaneId) {
        return {
          kind: "split",
          id: createNodeId("split"),
          direction,
          ratio: 0.5,
          first: curr,
          second: leafToInsert,
        };
      }
      return curr;
    }
    return {
      ...curr,
      first: walk(curr.first),
      second: walk(curr.second),
    };
  }
  return { tree: walk(node), createdLeaf: leafToInsert };
}

export function removePaneNode(node: PaneNode, targetPaneId: string): PaneNode | null {
  if (node.kind === "leaf") {
    return node.id === targetPaneId ? null : node;
  }
  const nextFirst = removePaneNode(node.first, targetPaneId);
  const nextSecond = removePaneNode(node.second, targetPaneId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return {
    ...node,
    first: nextFirst,
    second: nextSecond,
  };
}

export function updateSplitRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  const clamped = Math.min(0.85, Math.max(0.15, ratio));
  if (node.kind === "leaf") return node;
  if (node.id === splitId) {
    return { ...node, ratio: clamped };
  }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, clamped),
    second: updateSplitRatio(node.second, splitId, clamped),
  };
}

/**
 * Resize or convert an existing layout tree to match a preset count (1, 2, 4, 8)
 * while preserving existing active terminal leaves!
 */
export function applyLayoutPresetPreservingLeaves(
  currentRoot: PaneNode | undefined,
  targetCount: 1 | 2 | 4 | 8
): PaneNode {
  const existing = collectLeaves(currentRoot);
  const template = createPresetLayout(targetCount);
  let idx = 0;

  function hydrate(node: PaneNode): PaneNode {
    if (node.kind === "leaf") {
      if (idx < existing.length) {
        const preserved = existing[idx];
        idx += 1;
        return preserved;
      }
      return node;
    }
    return {
      ...node,
      first: hydrate(node.first),
      second: hydrate(node.second),
    };
  }

  return hydrate(template);
}
