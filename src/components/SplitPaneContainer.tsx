import React, { useRef } from "react";
import { findLeaf } from "../lib/layoutTree";
import { useAppStore } from "../store/useAppStore";
import type { PaneNode } from "../types";
import { TerminalPane } from "./TerminalPane";

interface SplitPaneContainerProps {
  tabId: string;
  node: PaneNode;
  activePaneId?: string;
}

export const SplitPaneContainer: React.FC<SplitPaneContainerProps> = ({
  tabId,
  node,
  activePaneId,
}) => {
  const fullscreenPaneId = useAppStore((s) => s.fullscreenPaneId);
  const resizeSplit = useAppStore((s) => s.resizeSplit);

  // Only treat fullscreen as active for this tab if the fullscreen pane lives inside this tree
  const activeFullscreenId =
    fullscreenPaneId && findLeaf(node, fullscreenPaneId) ? fullscreenPaneId : null;

  // IMPORTANT: Always keep RecursiveNode mounted in the exact same tree position
  // so toggling Fullscreen / Minimize NEVER unmounts xterm.js or wipes its scrollback buffer!
  return (
    <div
      className={`relative w-full h-full ${
        activeFullscreenId ? "" : "overflow-hidden"
      }`}
    >
      <RecursiveNode
        tabId={tabId}
        node={node}
        activePaneId={activePaneId}
        fullscreenPaneId={activeFullscreenId}
        onResize={(splitId, ratio) => resizeSplit(tabId, splitId, ratio)}
      />
    </div>
  );
};

interface RecursiveNodeProps {
  tabId: string;
  node: PaneNode;
  activePaneId?: string;
  fullscreenPaneId: string | null;
  onResize: (splitId: string, ratio: number) => void;
}

const RecursiveNode: React.FC<RecursiveNodeProps> = ({
  tabId,
  node,
  activePaneId,
  fullscreenPaneId,
  onResize,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  if (node.kind === "leaf") {
    const isThisFullscreen = fullscreenPaneId === node.id;
    return (
      <TerminalPane
        tabId={tabId}
        leaf={node}
        isActive={isThisFullscreen || node.id === activePaneId}
        isFullscreen={isThisFullscreen}
      />
    );
  }

  const isHorizontal = node.direction === "horizontal";

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = wrapperRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();

    const onMove = (moveEv: MouseEvent) => {
      if (isHorizontal) {
        const relX = (moveEv.clientX - rect.left) / Math.max(1, rect.width);
        onResize(node.id, relX);
      } else {
        const relY = (moveEv.clientY - rect.top) / Math.max(1, rect.height);
        onResize(node.id, relY);
      }
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };

    document.body.style.cursor = isHorizontal ? "col-resize" : "row-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const firstPct = `${(node.ratio * 100).toFixed(2)}%`;
  const secondPct = `${((1 - node.ratio) * 100).toFixed(2)}%`;
  const clipClass = fullscreenPaneId ? "" : "overflow-hidden";

  return (
    <div
      ref={wrapperRef}
      className={`flex w-full h-full ${clipClass} ${
        isHorizontal ? "flex-row" : "flex-col"
      }`}
    >
      <div
        style={isHorizontal ? { width: firstPct } : { height: firstPct }}
        className={`${clipClass} min-w-0 min-h-0`}
      >
        <RecursiveNode
          tabId={tabId}
          node={node.first}
          activePaneId={activePaneId}
          fullscreenPaneId={fullscreenPaneId}
          onResize={onResize}
        />
      </div>

      {/* Resizable Divider */}
      <div
        onMouseDown={startDrag}
        className={`shrink-0 bg-slate-800/90 hover:bg-sky-500/80 active:bg-sky-400 transition-colors z-10 ${
          isHorizontal ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"
        }`}
      />

      <div
        style={isHorizontal ? { width: secondPct } : { height: secondPct }}
        className={`${clipClass} min-w-0 min-h-0`}
      >
        <RecursiveNode
          tabId={tabId}
          node={node.second}
          activePaneId={activePaneId}
          fullscreenPaneId={fullscreenPaneId}
          onResize={onResize}
        />
      </div>
    </div>
  );
};
