import React, { useEffect } from "react";
import { base64ToUint8Array } from "./lib/base64";
import { ptyBus } from "./lib/ptyBus";
import { api, isTauriRuntime } from "./lib/tauri";
import { useAppStore } from "./store/useAppStore";
import { ModalsAndToasts } from "./components/Modals";
import { MonitoringBar } from "./components/MonitoringBar";
import { RemoteEditorView } from "./components/RemoteEditorView";
import { SftpManagerView } from "./components/SftpManagerView";
import { Sidebar } from "./components/Sidebar";
import { SplitPaneContainer } from "./components/SplitPaneContainer";
import { TopNav } from "./components/TopNav";
import { TunnelManagerView } from "./components/TunnelManagerView";

export const App: React.FC = () => {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const initialize = useAppStore((s) => s.initialize);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Subscribe to backend Tauri events (StrictMode-safe async cleanup)
  useEffect(() => {
    if (!isTauriRuntime()) return;

    let cancelled = false;
    const unsubs: (() => void)[] = [];

    void Promise.all([
      api.onPtyOutput((payload) => {
        const bytes = base64ToUint8Array(payload.dataBase64);
        ptyBus.publish(payload.ptyId, bytes);
      }),
      api.onPtyExit((payload) => {
        ptyBus.clear(payload.ptyId);
        useAppStore.getState().handlePtyExit(payload.ptyId, payload.reason);
      }),
      api.onHostKeyPrompt((payload) => {
        useAppStore.getState().enqueueHostKeyPrompt(payload);
      }),
      api.onSessionDisconnected((payload) => {
        useAppStore
          .getState()
          .handleSessionDisconnected(payload.connectionId, payload.reason);
      }),
      api.onTransferProgress((payload) => {
        useAppStore.getState().upsertTransferProgress(payload);
      }),
      api.onTunnelStatus((payload) => {
        useAppStore.getState().upsertTunnelStatus(payload);
      }),
    ]).then((fns) => {
      if (cancelled) {
        for (const fn of fns) fn();
        return;
      }
      unsubs.push(...fns);
    });

    return () => {
      cancelled = true;
      for (const fn of unsubs) fn();
    };
  }, []);

  // Global productivity keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useAppStore.getState();

      if (e.key === "Escape" && store.fullscreenPaneId) {
        store.toggleFullscreenPane(null);
        return;
      }

      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        void store.updatePreferences({
          sidebarCollapsed: !store.preferences.sidebarCollapsed,
        });
        return;
      }

      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        store.createTerminalTab(1);
        return;
      }

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.setBroadcastEnabled(!store.broadcastEnabled);
        return;
      }

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        store.openProfileModal(null);
        return;
      }

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        store.openSftpTab(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex flex-col w-screen h-screen bg-obsidian-950 text-slate-100 overflow-hidden">
      <TopNav />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar />

        {/* Main Workspace Canvas */}
        <main className="relative flex-1 min-w-0 min-h-0 bg-obsidian-950 overflow-hidden">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;

            // Keep terminal tabs mounted while connected so scrollback buffers stay intact;
            // lazily render inactive non-terminal tabs only when active.
            if (tab.kind !== "terminal" && !isActive) {
              return null;
            }

            return (
              <div
                key={tab.id}
                style={{ display: isActive ? "flex" : "none" }}
                className="w-full h-full flex-col overflow-hidden"
              >
                {tab.kind === "terminal" && tab.rootPane && (
                  <SplitPaneContainer
                    tabId={tab.id}
                    node={tab.rootPane}
                    activePaneId={tab.activePaneId}
                  />
                )}
                {tab.kind === "sftp" && (
                  <SftpManagerView initialConnectionId={tab.sftpConnectionId} />
                )}
                {tab.kind === "editor" && tab.editorFile && (
                  <RemoteEditorView tabId={tab.id} doc={tab.editorFile} />
                )}
                {tab.kind === "tunnels" && <TunnelManagerView />}
              </div>
            );
          })}
        </main>
      </div>

      <MonitoringBar />
      <ModalsAndToasts />
    </div>
  );
};
