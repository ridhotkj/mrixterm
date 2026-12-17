import React from "react";
import {
  AlertTriangle,
  Columns2,
  FileCode2,
  FolderKanban,
  Grid2x2,
  LayoutGrid,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radio,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { setWorkspaceDrag } from "../lib/dragState";
import { collectLeaves } from "../lib/layoutTree";
import { useAppStore } from "../store/useAppStore";

export const TopNav: React.FC = () => {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const broadcastEnabled = useAppStore((s) => s.broadcastEnabled);
  const broadcastTargetPaneIds = useAppStore((s) => s.broadcastTargetPaneIds);
  const preferences = useAppStore((s) => s.preferences);
  const updatePreferences = useAppStore((s) => s.updatePreferences);

  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const createTerminalTab = useAppStore((s) => s.createTerminalTab);
  const applyTabPreset = useAppStore((s) => s.applyTabPreset);
  const setBroadcastEnabled = useAppStore((s) => s.setBroadcastEnabled);
  const selectAllConnectedBroadcastTargets = useAppStore(
    (s) => s.selectAllConnectedBroadcastTargets
  );
  const clearBroadcastTargets = useAppStore((s) => s.clearBroadcastTargets);
  const getTargetBroadcastLeaves = useAppStore((s) => s.getTargetBroadcastLeaves);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const activePaneCount =
    activeTab?.kind === "terminal" && activeTab.rootPane
      ? collectLeaves(activeTab.rootPane).length
      : 0;

  const liveBroadcastTargets = getTargetBroadcastLeaves();

  return (
    <header className="flex flex-col shrink-0 bg-obsidian-900 border-b border-slate-800/90 select-none">
      {/* Primary Top Bar */}
      <div className="flex items-center justify-between h-11 px-3 gap-2">
        {/* Brand + Sidebar Toggle + Tabs */}
        <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
          <div className="flex items-center gap-2 pr-2.5 border-r border-slate-800 shrink-0">
            <button
              type="button"
              onClick={() =>
                void updatePreferences({
                  sidebarCollapsed: !preferences.sidebarCollapsed,
                })
              }
              className="p-1 rounded-md text-slate-400 hover:text-sky-300 hover:bg-obsidian-800 transition"
              title={
                preferences.sidebarCollapsed
                  ? "Expand Left Sidebar (Ctrl+B)"
                  : "Collapse Left Sidebar (Ctrl+B)"
              }
            >
              {preferences.sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <div className="w-6 h-6 rounded-md bg-sky-500/15 border border-sky-400/40 flex items-center justify-center text-sky-400 font-mono font-bold text-xs">
              &gt;_
            </div>
            <span className="text-xs font-bold tracking-wider text-slate-100">
              MRIXTERM
            </span>
          </div>

          {/* Scrollable Tabs (Terminal tabs are draggable into any Split Pane!) */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1">
            {tabs.map((tab) => {
              const isCurrent = tab.id === activeTabId;
              const isDirtyEditor =
                tab.kind === "editor" &&
                tab.editorFile &&
                tab.editorFile.content !== tab.editorFile.originalContent;

              const connectedCount =
                tab.kind === "terminal" && tab.rootPane
                  ? collectLeaves(tab.rootPane).filter((l) => l.status === "connected")
                      .length
                  : 0;

              return (
                <div
                  key={tab.id}
                  draggable={tab.kind === "terminal"}
                  onDragStart={(e) => {
                    if (tab.kind !== "terminal") return;
                    setWorkspaceDrag({
                      kind: "tab",
                      tabId: tab.id,
                      title: tab.title,
                    });
                    e.dataTransfer.setData("text/plain", `tab:${tab.id}`);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setWorkspaceDrag(null)}
                  onClick={() => setActiveTab(tab.id)}
                  title={
                    tab.kind === "terminal"
                      ? `${tab.title} — Drag onto any terminal pane to merge into split layout`
                      : tab.title
                  }
                  className={`group flex items-center gap-1.5 px-2.5 h-8 rounded-md text-xs cursor-pointer border transition shrink-0 max-w-[210px] ${
                    isCurrent
                      ? "bg-obsidian-800 text-slate-100 border-sky-500/50 shadow-sm"
                      : "bg-obsidian-950/60 text-slate-400 border-slate-800/70 hover:text-slate-200 hover:bg-obsidian-850"
                  }`}
                >
                  {tab.kind === "terminal" && (
                    <Terminal
                      className={`w-3.5 h-3.5 shrink-0 ${
                        connectedCount > 0 ? "text-emerald-400" : "text-slate-500"
                      }`}
                    />
                  )}
                  {tab.kind === "sftp" && (
                    <FolderKanban className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                  )}
                  {tab.kind === "editor" && (
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 text-violet-400" />
                  )}
                  {tab.kind === "tunnels" && (
                    <Network className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  )}

                  <span className="truncate font-medium">{tab.title}</span>

                  {tab.kind === "terminal" && connectedCount > 1 && (
                    <span className="px-1 rounded bg-slate-800 text-[10px] text-emerald-300 font-mono">
                      {connectedCount}
                    </span>
                  )}

                  {isDirtyEditor && (
                    <span
                      className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                      title="Unsaved changes"
                    />
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void closeTab(tab.id);
                    }}
                    className="opacity-60 group-hover:opacity-100 p-0.5 rounded hover:bg-slate-700 hover:text-rose-400"
                    title="Close tab"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => createTerminalTab(1)}
              className="flex items-center justify-center w-7 h-7 rounded-md bg-obsidian-850 hover:bg-obsidian-750 border border-slate-800 text-slate-300 hover:text-sky-300 shrink-0 transition"
              title="New Terminal Tab (Ctrl+T)"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right Controls: Split Layout Presets + Broadcast Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          {activeTab?.kind === "terminal" && (
            <div className="flex items-center bg-obsidian-950 border border-slate-800 rounded-md p-0.5">
              <button
                type="button"
                onClick={() => applyTabPreset(activeTab.id, 1)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition ${
                  activePaneCount === 1
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title="Single Terminal Pane"
              >
                <Square className="w-3 h-3" />
                <span>1</span>
              </button>
              <button
                type="button"
                onClick={() => applyTabPreset(activeTab.id, 2)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition ${
                  activePaneCount === 2
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title="Split 2 Terminal Panes"
              >
                <Columns2 className="w-3 h-3" />
                <span>2</span>
              </button>
              <button
                type="button"
                onClick={() => applyTabPreset(activeTab.id, 4)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition ${
                  activePaneCount === 4
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title="Split 4 Terminal Panes (2x2)"
              >
                <Grid2x2 className="w-3 h-3" />
                <span>4</span>
              </button>
              <button
                type="button"
                onClick={() => applyTabPreset(activeTab.id, 8)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition ${
                  activePaneCount === 8
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title="Split 8 Terminal Panes (2x4)"
              >
                <LayoutGrid className="w-3 h-3" />
                <span>8</span>
              </button>
            </div>
          )}

          {/* Global Broadcast Mode Toggle */}
          <button
            type="button"
            onClick={() => setBroadcastEnabled(!broadcastEnabled)}
            className={`flex items-center gap-1.5 px-3 h-8 rounded-md text-xs font-semibold border transition ${
              broadcastEnabled
                ? "bg-amber-500 text-slate-950 border-amber-400 shadow-[0_0_14px_rgba(245,158,11,0.35)]"
                : "bg-obsidian-850 text-slate-300 border-slate-700/80 hover:border-amber-500/50 hover:text-amber-300"
            }`}
            title="Toggle Multi-Server Broadcast Input Mode"
          >
            <Radio className={`w-3.5 h-3.5 ${broadcastEnabled ? "animate-pulse" : ""}`} />
            <span>Broadcast</span>
            {broadcastEnabled && (
              <span className="px-1.5 py-0.2 rounded bg-slate-950/25 text-[11px] font-mono">
                {liveBroadcastTargets.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Prominent Broadcast Mode Safety Warning Banner */}
      {broadcastEnabled && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-amber-950/70 border-t border-amber-500/40 text-xs text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="font-semibold text-amber-300">
              BROADCAST MODE ACTIVE:
            </span>
            <span className="truncate text-amber-100/90">
              {liveBroadcastTargets.length === 0
                ? "No connected target terminals selected. Click 'Broadcasting/Excluded' on terminal headers or select below."
                : `Keystrokes are sent simultaneously to ${liveBroadcastTargets.length} connected terminal(s): ${liveBroadcastTargets
                    .map((t) => t.title)
                    .join(", ")}`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 ml-3">
            <button
              type="button"
              onClick={() => selectAllConnectedBroadcastTargets("tab")}
              className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px]"
            >
              Select Tab Panes
            </button>
            <button
              type="button"
              onClick={() => selectAllConnectedBroadcastTargets("all")}
              className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px]"
            >
              Select All ({broadcastTargetPaneIds.length})
            </button>
            <button
              type="button"
              onClick={clearBroadcastTargets}
              className="px-2 py-0.5 rounded bg-slate-900/70 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px]"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setBroadcastEnabled(false)}
              className="px-2 py-0.5 rounded bg-rose-600/80 hover:bg-rose-500 text-white font-semibold text-[11px]"
            >
              Disable
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
