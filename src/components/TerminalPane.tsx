import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import {
  Columns2,
  Copy,
  ClipboardPaste,
  Eraser,
  Maximize2,
  Minimize2,
  Power,
  Radio,
  RefreshCw,
  Rows2,
  Search,
  Server,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { ptyBus } from "../lib/ptyBus";
import { api, isTauriRuntime } from "../lib/tauri";
import { encodeUtf8ToBase64 } from "../lib/base64";
import { getWorkspaceDrag, setWorkspaceDrag } from "../lib/dragState";
import { TERMINAL_THEMES } from "../lib/themes";
import { detectDestructiveCommand } from "../lib/broadcastSafety";
import { useAppStore } from "../store/useAppStore";
import type { PaneLeaf } from "../types";

interface TerminalPaneProps {
  tabId: string;
  leaf: PaneLeaf;
  isActive: boolean;
  isFullscreen: boolean;
}

export const TerminalPane: React.FC<TerminalPaneProps> = ({
  tabId,
  leaf,
  isActive,
  isFullscreen,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const lineBufferRef = useRef<string>("");

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [dropHint, setDropHint] = useState<string | null>(null);

  const profiles = useAppStore((s) => s.profiles);
  const preferences = useAppStore((s) => s.preferences);
  const broadcastEnabled = useAppStore((s) => s.broadcastEnabled);
  const broadcastTargetPaneIds = useAppStore((s) => s.broadcastTargetPaneIds);

  const setActivePane = useAppStore((s) => s.setActivePane);
  const connectPaneToProfile = useAppStore((s) => s.connectPaneToProfile);
  const disconnectPane = useAppStore((s) => s.disconnectPane);
  const reconnectPane = useAppStore((s) => s.reconnectPane);
  const splitPane = useAppStore((s) => s.splitPane);
  const moveTabIntoPane = useAppStore((s) => s.moveTabIntoPane);
  const closePane = useAppStore((s) => s.closePane);
  const toggleFullscreenPane = useAppStore((s) => s.toggleFullscreenPane);
  const toggleBroadcastTarget = useAppStore((s) => s.toggleBroadcastTarget);
  const openProfileModal = useAppStore((s) => s.openProfileModal);

  const isBroadcastTarget =
    broadcastEnabled &&
    broadcastTargetPaneIds.includes(leaf.id) &&
    leaf.status === "connected";

  const assignedProfile = profiles.find((p) => p.id === leaf.profileId);

  // Mount and wire xterm.js when connected to a PTY
  useEffect(() => {
    if (!leaf.ptyId || leaf.status !== "connected" || !containerRef.current) {
      return;
    }

    const ptyId = leaf.ptyId;
    const themeObj =
      TERMINAL_THEMES[preferences.terminalTheme]?.theme ??
      TERMINAL_THEMES.obsidian.theme;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "block",
      fontFamily: preferences.terminalFontFamily,
      fontSize: preferences.terminalFontSize,
      lineHeight: 1.18,
      scrollback: 10000,
      allowProposedApi: true,
      theme: themeObj,
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const webLinksAddon = new WebLinksAddon();

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(webLinksAddon);
    term.open(containerRef.current);

    termRef.current = term;
    fitRef.current = fitAddon;
    searchRef.current = searchAddon;

    const syncDimensions = () => {
      try {
        fitAddon.fit();
        term.refresh(0, Math.max(0, term.rows - 1));
        if (isTauriRuntime() && term.cols > 0 && term.rows > 0) {
          void api.resizePty(ptyId, term.cols, term.rows);
        }
      } catch {
        // ignore transient layout errors
      }
    };

    requestAnimationFrame(syncDimensions);

    const unsubscribeOutput = ptyBus.subscribe(ptyId, (bytes) => {
      term.write(bytes);
    });

    const dataDisposable = term.onData((data) => {
      const store = useAppStore.getState();
      const shouldBroadcast =
        store.broadcastEnabled &&
        store.broadcastTargetPaneIds.includes(leaf.id);

      if (!shouldBroadcast) {
        if (isTauriRuntime()) {
          void api.writePty(ptyId, encodeUtf8ToBase64(data));
        }
        return;
      }

      const targets = store.getTargetBroadcastLeaves();
      const targetPtyIds = targets.map((t) => t.ptyId!).filter(Boolean);
      if (targetPtyIds.length === 0) return;

      // Destructive broadcast safety check before sending Enter / newline
      const containsSubmit = data.includes("\r") || data.includes("\n");
      if (containsSubmit && store.preferences.confirmDestructiveBroadcast) {
        const candidateLine =
          data.length > 1 ? `${lineBufferRef.current}${data}` : lineBufferRef.current;
        const check = detectDestructiveCommand(candidateLine);
        if (check.isDestructive && targetPtyIds.length > 0) {
          const capturedBuffer = candidateLine.trim();
          lineBufferRef.current = "";
          store.setDestructivePrompt({
            title: "Destructive Broadcast Command Detected",
            command: capturedBuffer,
            reason: check.reason ?? "Potentially destructive operation across multiple servers",
            targetCount: targetPtyIds.length,
            onConfirm: async () => {
              store.setDestructivePrompt(null);
              await api.broadcastWritePty(targetPtyIds, encodeUtf8ToBase64(data));
            },
          });
          return;
        }
        lineBufferRef.current = "";
      } else if (data === "\x7f" || data === "\b") {
        lineBufferRef.current = lineBufferRef.current.slice(0, -1);
      } else if (data === "\x03" || data === "\x15") {
        // Ctrl+C or Ctrl+U clears line buffer
        lineBufferRef.current = "";
      } else if (!data.startsWith("\x1b")) {
        lineBufferRef.current += data;
      }

      if (isTauriRuntime()) {
        void api.broadcastWritePty(targetPtyIds, encodeUtf8ToBase64(data));
      }
    });

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(syncDimensions, 45);
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      dataDisposable.dispose();
      unsubscribeOutput();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, [leaf.ptyId, leaf.status, leaf.id]);

  // Live theme & font updates without reconnecting SSH!
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    const themeObj =
      TERMINAL_THEMES[preferences.terminalTheme]?.theme ??
      TERMINAL_THEMES.obsidian.theme;
    term.options.theme = themeObj;
    term.options.fontFamily = preferences.terminalFontFamily;
    term.options.fontSize = preferences.terminalFontSize;
    try {
      fitRef.current?.fit();
      if (leaf.ptyId && isTauriRuntime()) {
        void api.resizePty(leaf.ptyId, term.cols, term.rows);
      }
    } catch {
      // ignore
    }
  }, [
    preferences.terminalTheme,
    preferences.terminalFontFamily,
    preferences.terminalFontSize,
    leaf.ptyId,
  ]);

  // Refit cleanly when toggling Fullscreen <-> Split without unmounting xterm
  useEffect(() => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    const id = requestAnimationFrame(() => {
      try {
        fit.fit();
        term.refresh(0, Math.max(0, term.rows - 1));
        if (leaf.ptyId && isTauriRuntime() && term.cols > 0 && term.rows > 0) {
          void api.resizePty(leaf.ptyId, term.cols, term.rows);
        }
      } catch {
        // ignore
      }
    });
    return () => cancelAnimationFrame(id);
  }, [isFullscreen, leaf.ptyId]);

  const handleCopy = async () => {
    const sel = termRef.current?.getSelection();
    if (sel) {
      await navigator.clipboard.writeText(sel);
    }
    setContextMenu(null);
  };

  const handlePaste = async () => {
    setContextMenu(null);
    try {
      const text = await navigator.clipboard.readText();
      if (text && termRef.current) {
        termRef.current.paste(text);
      }
    } catch {
      // ignore clipboard permission error
    }
  };

  const handleClear = () => {
    termRef.current?.clear();
    setContextMenu(null);
  };

  return (
    <div
      onMouseDown={() => setActivePane(tabId, leaf.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        setActivePane(tabId, leaf.id);
        setContextMenu({ x: e.clientX, y: e.clientY });
      }}
      onClick={() => contextMenu && setContextMenu(null)}
      onDragOver={(e) => {
        const dragged = getWorkspaceDrag();
        if (!dragged) return;
        if (dragged.kind === "tab" && dragged.tabId === tabId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (dragged.kind === "tab") {
          setDropHint(
            leaf.status === "idle"
              ? `Drop to move "${dragged.title}" here (live session)`
              : `Drop to split & place "${dragged.title}" beside this pane`
          );
        } else if (dragged.kind === "sidebar-profile") {
          setDropHint(`Drop to connect "${dragged.name}" in this pane`);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropHint(null);
        }
      }}
      onDrop={(e) => {
        const dragged = getWorkspaceDrag();
        if (!dragged) return;
        e.preventDefault();
        e.stopPropagation();
        setDropHint(null);
        setWorkspaceDrag(null);
        if (dragged.kind === "tab" && dragged.tabId !== tabId) {
          moveTabIntoPane(dragged.tabId, tabId, leaf.id);
        } else if (dragged.kind === "sidebar-profile") {
          void connectPaneToProfile(tabId, leaf.id, dragged.profileId);
        }
      }}
      className={`${
        isFullscreen ? "absolute inset-0 z-30" : "relative h-full w-full"
      } flex flex-col bg-obsidian-950 overflow-hidden border transition-colors ${
        dropHint
          ? "border-sky-400 ring-2 ring-sky-400/60"
          : isBroadcastTarget
          ? "border-amber-500/80 ring-1 ring-amber-500/30"
          : isActive
          ? "border-sky-500/60"
          : "border-slate-800/80"
      }`}
    >
      {/* Visual Drop Overlay for dragging open Server Tabs or Sidebar Servers */}
      {dropHint && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-sky-950/60 backdrop-blur-[1px] border-2 border-dashed border-sky-400 m-1 rounded-lg">
          <div className="px-4 py-2 rounded-lg bg-obsidian-900/95 border border-sky-400/70 text-xs font-semibold text-sky-200 shadow-2xl">
            {dropHint}
          </div>
        </div>
      )}
      {/* Pane Top Header */}
      <div
        className={`flex items-center justify-between px-2.5 h-8 text-xs border-b select-none shrink-0 ${
          isBroadcastTarget
            ? "bg-amber-950/35 border-amber-500/40"
            : isActive
            ? "bg-obsidian-850 border-slate-800"
            : "bg-obsidian-900 border-slate-800/70"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {/* Status Indicator Dot */}
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              leaf.status === "connected"
                ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]"
                : leaf.status === "connecting"
                ? "bg-amber-400 animate-pulse"
                : leaf.status === "error"
                ? "bg-rose-500"
                : "bg-slate-600"
            }`}
          />

          {assignedProfile?.colorTag && (
            <span
              className="w-1.5 h-3.5 rounded-sm shrink-0"
              style={{ backgroundColor: assignedProfile.colorTag }}
            />
          )}

          <span className="font-medium text-slate-200 truncate">{leaf.title}</span>

          {assignedProfile && (
            <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
              ({assignedProfile.hostname}:{assignedProfile.port})
            </span>
          )}

          {/* Broadcast Target Toggle Chip */}
          {broadcastEnabled && leaf.status === "connected" && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleBroadcastTarget(leaf.id);
              }}
              className={`ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide uppercase transition ${
                isBroadcastTarget
                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/50"
                  : "bg-slate-800 text-slate-400 border border-slate-700 hover:text-slate-200"
              }`}
              title="Include or exclude this pane from Broadcast Mode"
            >
              <Radio className="w-2.5 h-2.5" />
              {isBroadcastTarget ? "Broadcasting" : "Excluded"}
            </button>
          )}
        </div>

        {/* Pane Controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          {leaf.status === "connected" && (
            <>
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                title="Search in terminal"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleClear}
                className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                title="Clear terminal buffer"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => splitPane(tabId, leaf.id, "horizontal")}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            title="Split Right"
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => splitPane(tabId, leaf.id, "vertical")}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            title="Split Down"
          >
            <Rows2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => toggleFullscreenPane(leaf.id)}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen Pane"}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5 text-sky-400" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          {leaf.status === "connected" && (
            <button
              type="button"
              onClick={() => void disconnectPane(tabId, leaf.id)}
              className="p-1 rounded text-slate-400 hover:text-amber-400 hover:bg-slate-800"
              title="Disconnect session"
            >
              <Power className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void closePane(tabId, leaf.id)}
            className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800"
            title="Close pane"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Search Bar */}
      {searchOpen && leaf.status === "connected" && (
        <div className="absolute top-9 right-3 z-20 flex items-center gap-1.5 bg-obsidian-800 border border-slate-700 rounded-md px-2 py-1 shadow-xl">
          <Search className="w-3.5 h-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            autoFocus
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value) {
                searchRef.current?.findNext(e.target.value);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (e.shiftKey) {
                  searchRef.current?.findPrevious(searchQuery);
                } else {
                  searchRef.current?.findNext(searchQuery);
                }
              } else if (e.key === "Escape") {
                setSearchOpen(false);
                termRef.current?.focus();
              }
            }}
            placeholder="Find in terminal..."
            className="bg-transparent text-xs text-slate-100 focus:outline-none w-44"
          />
          <button
            type="button"
            onClick={() => searchRef.current?.findPrevious(searchQuery)}
            className="text-[11px] px-1.5 py-0.5 rounded bg-slate-700/70 hover:bg-slate-700 text-slate-200"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => searchRef.current?.findNext(searchQuery)}
            className="text-[11px] px-1.5 py-0.5 rounded bg-slate-700/70 hover:bg-slate-700 text-slate-200"
          >
            Next
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="text-slate-400 hover:text-slate-200 p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Terminal / Connection Selector Body */}
      {leaf.status === "connected" ? (
        <div
          ref={containerRef}
          className="flex-1 w-full h-full overflow-hidden select-text"
          onClick={() => termRef.current?.focus()}
        />
      ) : leaf.status === "connecting" ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-400 p-6">
          <RefreshCw className="w-7 h-7 text-sky-400 animate-spin" />
          <div className="text-sm font-medium text-slate-200">
            Establishing SSH session to {assignedProfile?.hostname ?? "server"}...
          </div>
          <div className="text-xs text-slate-500">
            Verifying host key and negotiating encrypted PTY channel
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-6 overflow-y-auto">
          <div className="max-w-md w-full bg-obsidian-900/90 border border-slate-800/90 rounded-xl p-5 shadow-lg">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="p-2 rounded-lg bg-sky-500/10 text-sky-400">
                <TerminalIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {leaf.status === "disconnected"
                    ? "Session Disconnected"
                    : leaf.status === "error"
                    ? "Connection Error"
                    : "Connect Terminal Pane"}
                </h3>
                <p className="text-xs text-slate-400">
                  Choose an SSH server profile for this pane
                </p>
              </div>
            </div>

            {leaf.errorMessage && (
              <div className="mb-3 p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300 break-words">
                {leaf.errorMessage}
              </div>
            )}

            {leaf.profileId && (leaf.status === "disconnected" || leaf.status === "error") && (
              <button
                type="button"
                onClick={() => void reconnectPane(tabId, leaf.id)}
                className="w-full mb-3 flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reconnect to {assignedProfile?.name ?? "Server"}
              </button>
            )}

            {profiles.length === 0 ? (
              <div className="text-center py-4">
                <p className="text-xs text-slate-400 mb-3">
                  No SSH server profiles configured yet.
                </p>
                <button
                  type="button"
                  onClick={() => openProfileModal(null)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition"
                >
                  <Server className="w-3.5 h-3.5" />
                  Add First SSH Server
                </button>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void connectPaneToProfile(tabId, leaf.id, p.id)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-obsidian-850 hover:bg-obsidian-750 border border-slate-800/80 hover:border-sky-500/40 text-left transition group"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-200 group-hover:text-sky-300 truncate">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate font-mono">
                        {p.username ? `${p.username}@` : ""}
                        {p.hostname}:{p.port}
                      </div>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 group-hover:bg-sky-500/20 group-hover:text-sky-300">
                      Connect
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pane Context Menu */}
      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x }}
          className="fixed z-50 w-48 py-1 bg-obsidian-800 border border-slate-700 rounded-lg shadow-2xl text-xs text-slate-200"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left"
          >
            <Copy className="w-3.5 h-3.5 text-slate-400" /> Copy Selection
          </button>
          <button
            type="button"
            onClick={() => void handlePaste()}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left"
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-slate-400" /> Paste
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(true);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left"
          >
            <Search className="w-3.5 h-3.5 text-slate-400" /> Find in Terminal
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left"
          >
            <Eraser className="w-3.5 h-3.5 text-slate-400" /> Clear Buffer
          </button>
          <div className="my-1 border-t border-slate-700/80" />
          <button
            type="button"
            onClick={() => {
              splitPane(tabId, leaf.id, "horizontal");
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left"
          >
            <Columns2 className="w-3.5 h-3.5 text-slate-400" /> Split Right
          </button>
          <button
            type="button"
            onClick={() => {
              splitPane(tabId, leaf.id, "vertical");
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left"
          >
            <Rows2 className="w-3.5 h-3.5 text-slate-400" /> Split Down
          </button>
          {broadcastEnabled && leaf.status === "connected" && (
            <button
              type="button"
              onClick={() => {
                toggleBroadcastTarget(leaf.id);
                setContextMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left text-amber-300"
            >
              <Radio className="w-3.5 h-3.5" />
              {isBroadcastTarget ? "Exclude from Broadcast" : "Include in Broadcast"}
            </button>
          )}
          <div className="my-1 border-t border-slate-700/80" />
          {leaf.profileId && (
            <button
              type="button"
              onClick={() => {
                void reconnectPane(tabId, leaf.id);
                setContextMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-slate-700/70 text-left"
            >
              <RefreshCw className="w-3.5 h-3.5 text-sky-400" /> Reconnect
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void closePane(tabId, leaf.id);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-rose-950/60 text-rose-400 text-left"
          >
            <X className="w-3.5 h-3.5" /> Close Pane
          </button>
        </div>
      )}
    </div>
  );
};
