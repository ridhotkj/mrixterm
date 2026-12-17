import { create } from "zustand";
import { api, isTauriRuntime } from "../lib/tauri";
import {
  applyLayoutPresetPreservingLeaves,
  collectLeaves,
  createEmptyLeaf,
  createNodeId,
  createPresetLayout,
  findLeaf,
  removePaneNode,
  splitPaneNode,
  updateLeaf,
  updateSplitRatio,
} from "../lib/layoutTree";
import { inferMonacoLanguage } from "../lib/format";
import { encodeUtf8ToBase64 } from "../lib/base64";
import type {
  ActiveSessionInfo,
  CommandSnippet,
  ConnectionHistoryEntry,
  HostKeyPromptPayload,
  KnownHostEntry,
  OpenEditorDocument,
  PaneLeaf,
  ServerGroup,
  ServerMetrics,
  ServerProfile,
  SidebarSection,
  SplitDirection,
  TransferProgressEvent,
  TunnelConfig,
  TunnelRuntimeStatus,
  UiPreferences,
  WorkspaceSession,
  WorkspaceTab,
} from "../types";

export interface ToastItem {
  id: string;
  kind: "info" | "success" | "warning" | "error";
  title: string;
  message?: string;
}

export interface DestructivePromptState {
  title: string;
  command: string;
  reason: string;
  targetCount: number;
  onConfirm: () => Promise<void> | void;
}

export interface SecretPromptState {
  profile: ServerProfile;
  tabId?: string;
  paneId?: string;
  mode: "password" | "passphrase";
  onSubmit: (secret: string) => Promise<void>;
}

const DEFAULT_PREFERENCES: UiPreferences = {
  terminalTheme: "obsidian",
  terminalFontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  terminalFontSize: 14,
  monitoringIntervalSecs: 3,
  monitoringEnabled: true,
  sidebarCollapsed: false,
  bottomPanelExpanded: true,
  confirmDestructiveBroadcast: true,
  createRemoteBackupOnSave: true,
};

interface AppState {
  initialized: boolean;
  sidebarSection: SidebarSection;
  profiles: ServerProfile[];
  groups: ServerGroup[];
  history: ConnectionHistoryEntry[];
  knownHosts: KnownHostEntry[];
  tunnels: TunnelConfig[];
  tunnelStatuses: Record<string, TunnelRuntimeStatus>;
  snippets: CommandSnippet[];
  workspaces: WorkspaceSession[];
  preferences: UiPreferences;

  sessions: Record<string, ActiveSessionInfo>;
  metricsByConnection: Record<string, ServerMetrics>;
  selectedMonitorConnectionId: string | null;

  tabs: WorkspaceTab[];
  activeTabId: string | null;
  fullscreenPaneId: string | null;

  // Broadcast state
  broadcastEnabled: boolean;
  broadcastTargetPaneIds: string[];

  // Transfers
  transfers: Record<string, TransferProgressEvent>;

  // Modals & notifications
  profileModalOpen: boolean;
  editingProfile: ServerProfile | null;
  hostKeyPrompts: HostKeyPromptPayload[];
  destructivePrompt: DestructivePromptState | null;
  secretPrompt: SecretPromptState | null;
  toasts: ToastItem[];

  // Actions
  initialize: () => Promise<void>;
  refreshAllData: () => Promise<void>;
  setSidebarSection: (section: SidebarSection) => void;
  updatePreferences: (patch: Partial<UiPreferences>) => Promise<void>;

  openProfileModal: (profile?: ServerProfile | null) => void;
  closeProfileModal: () => void;

  // Tabs & Terminal Layout
  createTerminalTab: (preset?: 1 | 2 | 4 | 8, title?: string) => string;
  openAndConnectProfile: (profileId: string, inCurrentEmptyPane?: boolean) => Promise<void>;
  connectPaneToProfile: (
    tabId: string,
    paneId: string,
    profileId: string,
    passwordOverride?: string | null,
    passphraseOverride?: string | null
  ) => Promise<void>;
  disconnectPane: (tabId: string, paneId: string) => Promise<void>;
  reconnectPane: (tabId: string, paneId: string) => Promise<void>;
  splitPane: (tabId: string, paneId: string, direction: SplitDirection) => void;
  moveTabIntoPane: (
    sourceTabId: string,
    targetTabId: string,
    targetPaneId: string
  ) => void;
  applyTabPreset: (tabId: string, count: 1 | 2 | 4 | 8) => void;
  resizeSplit: (tabId: string, splitId: string, ratio: number) => void;
  closePane: (tabId: string, paneId: string) => Promise<void>;
  setActiveTab: (tabId: string) => void;
  setActivePane: (tabId: string, paneId: string) => void;
  closeTab: (tabId: string) => Promise<void>;
  toggleFullscreenPane: (paneId?: string | null) => void;

  // SFTP & Editor & Tunnels tabs
  openSftpTab: (connectionId?: string | null) => void;
  openTunnelsTab: () => void;
  openRemoteFileInEditor: (
    connectionId: string,
    profileName: string,
    remotePath: string
  ) => Promise<void>;
  updateEditorContent: (tabId: string, content: string) => void;
  saveEditorTab: (tabId: string, forceOverwrite?: boolean) => Promise<void>;

  // Broadcast
  setBroadcastEnabled: (enabled: boolean) => void;
  toggleBroadcastTarget: (paneId: string) => void;
  selectAllConnectedBroadcastTargets: (scope: "tab" | "all") => void;
  clearBroadcastTargets: () => void;
  getTargetBroadcastLeaves: () => PaneLeaf[];
  executeSnippetOrCommand: (
    command: string,
    useBroadcast: boolean,
    explicitlyDestructive?: boolean
  ) => Promise<void>;

  // Workspace save/restore
  saveCurrentWorkspace: (name: string) => Promise<void>;
  restoreWorkspace: (workspace: WorkspaceSession) => Promise<void>;

  // Prompts & Toasts
  enqueueHostKeyPrompt: (prompt: HostKeyPromptPayload) => void;
  resolveHostKeyPrompt: (requestId: string, accept: boolean) => Promise<void>;
  setDestructivePrompt: (prompt: DestructivePromptState | null) => void;
  setSecretPrompt: (prompt: SecretPromptState | null) => void;
  handlePtyExit: (ptyId: string, reason: string) => void;
  handleSessionDisconnected: (connectionId: string, reason: string) => void;
  cleanupUnusedConnections: (candidateIds: (string | null | undefined)[]) => Promise<void>;
  upsertTransferProgress: (ev: TransferProgressEvent) => void;
  upsertTunnelStatus: (st: TunnelRuntimeStatus) => void;
  setSelectedMonitorConnection: (connectionId: string | null) => void;
  addToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  sidebarSection: "servers",
  profiles: [],
  groups: [],
  history: [],
  knownHosts: [],
  tunnels: [],
  tunnelStatuses: {},
  snippets: [],
  workspaces: [],
  preferences: DEFAULT_PREFERENCES,

  sessions: {},
  metricsByConnection: {},
  selectedMonitorConnectionId: null,

  tabs: [],
  activeTabId: null,
  fullscreenPaneId: null,

  broadcastEnabled: false,
  broadcastTargetPaneIds: [],

  transfers: {},

  profileModalOpen: false,
  editingProfile: null,
  hostKeyPrompts: [],
  destructivePrompt: null,
  secretPrompt: null,
  toasts: [],

  initialize: async () => {
    if (get().initialized) return;
    if (!isTauriRuntime()) {
      const initialTabId = get().createTerminalTab(1, "Workspace 1");
      set({ initialized: true, activeTabId: initialTabId });
      return;
    }

    try {
      await get().refreshAllData();
      const prefs = await api.getPreferences();
      set({ preferences: prefs });

      // Check if last active workspace exists; otherwise open a clean terminal tab
      const workspaces = get().workspaces;
      const lastActive = workspaces.find((w) => w.isLastActive);
      if (lastActive) {
        try {
          const parsed = JSON.parse(lastActive.layoutJson) as WorkspaceTab[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            // Reset runtime IDs so user can click reconnect or auto-connect
            const sanitized: WorkspaceTab[] = parsed.map((t) => {
              if (t.kind === "terminal" && t.rootPane) {
                const leaves = collectLeaves(t.rootPane);
                let tree = t.rootPane;
                for (const lf of leaves) {
                  tree = updateLeaf(tree, lf.id, (curr) => ({
                    ...curr,
                    connectionId: null,
                    ptyId: null,
                    status: "idle",
                    errorMessage: null,
                  }));
                }
                return { ...t, rootPane: tree };
              }
              return t;
            });
            set({
              tabs: sanitized,
              activeTabId: sanitized[0].id,
              initialized: true,
            });
            return;
          }
        } catch {
          // fallback to clean tab
        }
      }

      const tabId = get().createTerminalTab(1, "Terminal 1");
      set({ initialized: true, activeTabId: tabId });
    } catch (err) {
      const tabId = get().createTerminalTab(1, "Terminal 1");
      set({ initialized: true, activeTabId: tabId });
      get().addToast({
        kind: "error",
        title: "Initialization Error",
        message: String(err),
      });
    }
  },

  refreshAllData: async () => {
    if (!isTauriRuntime()) return;
    const [profiles, groups, history, knownHosts, tunnels, tunnelStList, snippets, workspaces, activeSessions] =
      await Promise.all([
        api.listProfiles(),
        api.listGroups(),
        api.listConnectionHistory(60),
        api.listKnownHosts(),
        api.listTunnels(),
        api.listTunnelStatuses(),
        api.listSnippets(),
        api.listWorkspaces(),
        api.listActiveSessions(),
      ]);

    const sessionsMap: Record<string, ActiveSessionInfo> = {};
    for (const s of activeSessions) {
      sessionsMap[s.connectionId] = s;
    }
    const tunnelMap: Record<string, TunnelRuntimeStatus> = {};
    for (const ts of tunnelStList) {
      tunnelMap[ts.tunnelId] = ts;
    }

    set((state) => ({
      profiles,
      groups,
      history,
      knownHosts,
      tunnels,
      tunnelStatuses: tunnelMap,
      snippets,
      workspaces,
      sessions: sessionsMap,
      selectedMonitorConnectionId:
        state.selectedMonitorConnectionId && sessionsMap[state.selectedMonitorConnectionId]
          ? state.selectedMonitorConnectionId
          : activeSessions[0]?.connectionId ?? null,
    }));
  },

  setSidebarSection: (section) => set({ sidebarSection: section }),

  updatePreferences: async (patch) => {
    const next = { ...get().preferences, ...patch };
    set({ preferences: next });
    if (isTauriRuntime()) {
      await api.savePreferences(next);
    }
  },

  openProfileModal: (profile = null) =>
    set({ profileModalOpen: true, editingProfile: profile }),
  closeProfileModal: () => set({ profileModalOpen: false, editingProfile: null }),

  createTerminalTab: (preset = 1, title) => {
    const rootPane = createPresetLayout(preset);
    const leaves = collectLeaves(rootPane);
    const tabId = createNodeId("tab");
    const tabNumber = get().tabs.filter((t) => t.kind === "terminal").length + 1;
    const newTab: WorkspaceTab = {
      id: tabId,
      title: title ?? `Terminal ${tabNumber}`,
      kind: "terminal",
      rootPane,
      activePaneId: leaves[0]?.id,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: tabId,
    }));
    return tabId;
  },

  openAndConnectProfile: async (profileId, inCurrentEmptyPane = true) => {
    const state = get();
    const profile = state.profiles.find((p) => p.id === profileId);
    if (!profile) return;

    let targetTab = state.tabs.find((t) => t.id === state.activeTabId);
    if (inCurrentEmptyPane && targetTab && targetTab.kind === "terminal" && targetTab.rootPane) {
      const leaves = collectLeaves(targetTab.rootPane);
      const activeLeaf =
        leaves.find((l) => l.id === targetTab!.activePaneId && l.status === "idle") ??
        leaves.find((l) => l.status === "idle");
      if (activeLeaf) {
        await get().connectPaneToProfile(targetTab.id, activeLeaf.id, profileId);
        return;
      }
    }

    const newTabId = get().createTerminalTab(1, profile.name);
    const createdTab = get().tabs.find((t) => t.id === newTabId);
    const firstLeaf = createdTab?.rootPane ? collectLeaves(createdTab.rootPane)[0] : null;
    if (firstLeaf) {
      await get().connectPaneToProfile(newTabId, firstLeaf.id, profileId);
    }
  },

  connectPaneToProfile: async (
    tabId,
    paneId,
    profileId,
    passwordOverride = null,
    passphraseOverride = null
  ) => {
    const profile = get().profiles.find((p) => p.id === profileId);
    if (!profile) return;

    // Check if secret is required before attempting connection
    if (
      profile.authMethod === "password" &&
      !profile.hasSavedSecret &&
      passwordOverride === null
    ) {
      set({
        secretPrompt: {
          profile,
          tabId,
          paneId,
          mode: "password",
          onSubmit: async (secret) => {
            set({ secretPrompt: null });
            await get().connectPaneToProfile(tabId, paneId, profileId, secret, null);
          },
        },
      });
      return;
    }

    if (
      profile.authMethod === "privateKey" &&
      profile.hasPassphrase &&
      !profile.hasSavedSecret &&
      passphraseOverride === null
    ) {
      set({
        secretPrompt: {
          profile,
          tabId,
          paneId,
          mode: "passphrase",
          onSubmit: async (secret) => {
            set({ secretPrompt: null });
            await get().connectPaneToProfile(tabId, paneId, profileId, null, secret);
          },
        },
      });
      return;
    }

    // Disconnect old pty if any
    const existingTab = get().tabs.find((t) => t.id === tabId);
    const existingLeaf = findLeaf(existingTab?.rootPane, paneId);
    if (existingLeaf?.ptyId && isTauriRuntime()) {
      try {
        await api.closePty(existingLeaf.ptyId);
      } catch {
        // ignore
      }
    }

    // Set connecting state
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId || !t.rootPane) return t;
        const nextRoot = updateLeaf(t.rootPane, paneId, (lf) => ({
          ...lf,
          profileId,
          title: profile.name,
          status: "connecting",
          errorMessage: null,
          ptyId: null,
        }));
        const leafCount = collectLeaves(nextRoot).length;
        return {
          ...t,
          title: leafCount === 1 ? profile.name : t.title,
          rootPane: nextRoot,
          activePaneId: paneId,
        };
      }),
    }));

    try {
      const session = await api.connectSsh(profileId, passwordOverride, passphraseOverride);
      const ptyId = await api.openPty(session.connectionId, 100, 30);

      set((state) => ({
        sessions: {
          ...state.sessions,
          [session.connectionId]: {
            ...session,
            activePtyCount: session.activePtyCount + 1,
          },
        },
        selectedMonitorConnectionId:
          state.selectedMonitorConnectionId ?? session.connectionId,
        tabs: state.tabs.map((t) => {
          if (t.id !== tabId || !t.rootPane) return t;
          return {
            ...t,
            rootPane: updateLeaf(t.rootPane, paneId, (lf) => ({
              ...lf,
              profileId,
              connectionId: session.connectionId,
              ptyId,
              title: profile.username
                ? `${profile.username}@${profile.hostname}`
                : profile.hostname,
              status: "connected",
              errorMessage: null,
            })),
          };
        }),
      }));

      // Refresh history & auto-started tunnels
      void get().refreshAllData();
    } catch (err) {
      const errMsg = String(err);
      set((state) => ({
        tabs: state.tabs.map((t) => {
          if (t.id !== tabId || !t.rootPane) return t;
          return {
            ...t,
            rootPane: updateLeaf(t.rootPane, paneId, (lf) => ({
              ...lf,
              profileId,
              status: "error",
              errorMessage: errMsg,
            })),
          };
        }),
      }));
      get().addToast({
        kind: "error",
        title: `Connection failed (${profile.name})`,
        message: errMsg,
      });
      void get().refreshAllData();
    }
  },

  disconnectPane: async (tabId, paneId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    const leaf = findLeaf(tab?.rootPane, paneId);
    if (!leaf) return;

    const prevConnectionId = leaf.connectionId;

    if (leaf.ptyId && isTauriRuntime()) {
      try {
        await api.closePty(leaf.ptyId);
      } catch {
        // ignore
      }
    }

    set((state) => ({
      broadcastTargetPaneIds: state.broadcastTargetPaneIds.filter((id) => id !== paneId),
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId || !t.rootPane) return t;
        return {
          ...t,
          rootPane: updateLeaf(t.rootPane, paneId, (lf) => ({
            ...lf,
            connectionId: null,
            ptyId: null,
            status: "disconnected",
          })),
        };
      }),
    }));

    await get().cleanupUnusedConnections([prevConnectionId]);
    void get().refreshAllData();
  },

  reconnectPane: async (tabId, paneId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    const leaf = findLeaf(tab?.rootPane, paneId);
    if (!leaf?.profileId) return;
    await get().connectPaneToProfile(tabId, paneId, leaf.profileId);
  },

  splitPane: (tabId, paneId, direction) => {
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId || !t.rootPane) return t;
        const { tree, createdLeaf } = splitPaneNode(t.rootPane, paneId, direction);
        return {
          ...t,
          rootPane: tree,
          activePaneId: createdLeaf.id,
        };
      }),
    }));
  },

  moveTabIntoPane: (sourceTabId, targetTabId, targetPaneId) => {
    if (sourceTabId === targetTabId) return;
    const state = get();
    const sourceTab = state.tabs.find((t) => t.id === sourceTabId);
    const targetTab = state.tabs.find((t) => t.id === targetTabId);
    if (
      !sourceTab ||
      sourceTab.kind !== "terminal" ||
      !sourceTab.rootPane ||
      !targetTab ||
      targetTab.kind !== "terminal" ||
      !targetTab.rootPane
    ) {
      return;
    }

    const sourceLeaves = collectLeaves(sourceTab.rootPane);
    const movingLeaf =
      sourceLeaves.find((l) => l.id === sourceTab.activePaneId) ??
      sourceLeaves.find((l) => l.status === "connected") ??
      sourceLeaves[0];
    if (!movingLeaf) return;

    const targetLeaf = findLeaf(targetTab.rootPane, targetPaneId);
    if (!targetLeaf) return;

    const remainingSourceRoot = removePaneNode(sourceTab.rootPane, movingLeaf.id);

    let nextTargetRoot = targetTab.rootPane;
    if (targetLeaf.status === "idle" && !targetLeaf.ptyId) {
      // Replace the empty pane slot directly with the live moving leaf
      nextTargetRoot = updateLeaf(targetTab.rootPane, targetPaneId, () => movingLeaf);
    } else {
      // Target pane already has a session -> split right and place the live leaf next to it
      const { tree } = splitPaneNode(
        targetTab.rootPane,
        targetPaneId,
        "horizontal",
        movingLeaf
      );
      nextTargetRoot = tree;
    }

    set((curr) => {
      const nextTabs: WorkspaceTab[] = [];
      for (const tab of curr.tabs) {
        if (tab.id === sourceTabId) {
          if (remainingSourceRoot) {
            const remLeaves = collectLeaves(remainingSourceRoot);
            nextTabs.push({
              ...tab,
              rootPane: remainingSourceRoot,
              activePaneId: remLeaves[0]?.id,
            });
          }
          // If source tab is now empty, remove it without closing the moved PTY/SSH!
        } else if (tab.id === targetTabId) {
          nextTabs.push({
            ...tab,
            rootPane: nextTargetRoot,
            activePaneId: movingLeaf.id,
          });
        } else {
          nextTabs.push(tab);
        }
      }

      // If Broadcast Mode is active and the moved leaf is connected, auto-include it
      const nextBroadcastTargets =
        curr.broadcastEnabled &&
        movingLeaf.status === "connected" &&
        !curr.broadcastTargetPaneIds.includes(movingLeaf.id)
          ? [...curr.broadcastTargetPaneIds, movingLeaf.id]
          : curr.broadcastTargetPaneIds;

      return {
        tabs: nextTabs,
        activeTabId: targetTabId,
        broadcastTargetPaneIds: nextBroadcastTargets,
      };
    });
  },

  applyTabPreset: (tabId, count) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab || tab.kind !== "terminal") return;

    // Close excess PTYs if shrinking layout
    const beforeLeaves = collectLeaves(tab.rootPane);
    const nextTree = applyLayoutPresetPreservingLeaves(tab.rootPane, count);
    const afterIds = new Set(collectLeaves(nextTree).map((l) => l.id));

    const removedConnIds: (string | null | undefined)[] = [];
    for (const oldLeaf of beforeLeaves) {
      if (!afterIds.has(oldLeaf.id)) {
        removedConnIds.push(oldLeaf.connectionId);
        if (oldLeaf.ptyId && isTauriRuntime()) {
          void api.closePty(oldLeaf.ptyId).catch(() => {});
        }
      }
    }

    const nextLeaves = collectLeaves(nextTree);
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              rootPane: nextTree,
              activePaneId:
                t.activePaneId && afterIds.has(t.activePaneId)
                  ? t.activePaneId
                  : nextLeaves[0]?.id,
            }
          : t
      ),
    }));
    void get().cleanupUnusedConnections(removedConnIds);
  },

  resizeSplit: (tabId, splitId, ratio) => {
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId || !t.rootPane) return t;
        return {
          ...t,
          rootPane: updateSplitRatio(t.rootPane, splitId, ratio),
        };
      }),
    }));
  },

  closePane: async (tabId, paneId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab || !tab.rootPane) return;

    const leaf = findLeaf(tab.rootPane, paneId);
    const prevConnId = leaf?.connectionId;
    if (leaf?.ptyId && isTauriRuntime()) {
      try {
        await api.closePty(leaf.ptyId);
      } catch {
        // ignore
      }
    }

    const nextTree = removePaneNode(tab.rootPane, paneId);
    if (!nextTree) {
      await get().closeTab(tabId);
      return;
    }

    const remainingLeaves = collectLeaves(nextTree);
    set((state) => ({
      fullscreenPaneId: state.fullscreenPaneId === paneId ? null : state.fullscreenPaneId,
      broadcastTargetPaneIds: state.broadcastTargetPaneIds.filter((id) => id !== paneId),
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              rootPane: nextTree,
              activePaneId:
                t.activePaneId === paneId ? remainingLeaves[0]?.id : t.activePaneId,
            }
          : t
      ),
    }));
    await get().cleanupUnusedConnections([prevConnId]);
    void get().refreshAllData();
  },

  setActiveTab: (tabId) => set({ activeTabId: tabId, fullscreenPaneId: null }),

  setActivePane: (tabId, paneId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    const leaf = findLeaf(tab?.rootPane, paneId);
    set((state) => ({
      selectedMonitorConnectionId:
        leaf?.connectionId ?? state.selectedMonitorConnectionId,
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, activePaneId: paneId } : t)),
    }));
  },

  closeTab: async (tabId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;

    if (tab.kind === "editor" && tab.editorFile) {
      const hasUnsaved = tab.editorFile.content !== tab.editorFile.originalContent;
      if (hasUnsaved) {
        const proceed = window.confirm(
          `Discard unsaved changes to "${tab.editorFile.fileName}"?`
        );
        if (!proceed) return;
      }
    }

    const candidateConnIds: (string | null | undefined)[] = [];
    if (tab.kind === "sftp" && tab.sftpConnectionId) {
      candidateConnIds.push(tab.sftpConnectionId);
    }
    if (tab.kind === "editor" && tab.editorFile?.connectionId) {
      candidateConnIds.push(tab.editorFile.connectionId);
    }
    if (tab.kind === "terminal" && tab.rootPane) {
      const leaves = collectLeaves(tab.rootPane);
      for (const lf of leaves) {
        candidateConnIds.push(lf.connectionId);
        if (lf.ptyId && isTauriRuntime()) {
          try {
            await api.closePty(lf.ptyId);
          } catch {
            // ignore
          }
        }
      }
    }

    set((state) => {
      const remaining = state.tabs.filter((t) => t.id !== tabId);
      let nextActive = state.activeTabId;
      if (state.activeTabId === tabId) {
        nextActive = remaining[remaining.length - 1]?.id ?? null;
      }
      return {
        tabs: remaining,
        activeTabId: nextActive,
        fullscreenPaneId: null,
      };
    });

    await get().cleanupUnusedConnections(candidateConnIds);

    if (get().tabs.length === 0) {
      get().createTerminalTab(1, "Terminal 1");
    }
    void get().refreshAllData();
  },

  toggleFullscreenPane: (paneId) => {
    set((state) => ({
      fullscreenPaneId:
        paneId === undefined
          ? null
          : state.fullscreenPaneId === paneId
          ? null
          : paneId,
    }));
  },

  openSftpTab: (connectionId = null) => {
    const existing = get().tabs.find(
      (t) => t.kind === "sftp" && (!connectionId || t.sftpConnectionId === connectionId)
    );
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const activeSessions = Object.values(get().sessions);
    const chosenConn = connectionId ?? activeSessions[0]?.connectionId ?? null;
    const session = chosenConn ? get().sessions[chosenConn] : null;
    const tabId = createNodeId("sftp");
    const newTab: WorkspaceTab = {
      id: tabId,
      title: session ? `SFTP: ${session.profileName}` : "SFTP File Manager",
      kind: "sftp",
      sftpConnectionId: chosenConn,
    };
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: tabId,
    }));
  },

  openTunnelsTab: () => {
    const existing = get().tabs.find((t) => t.kind === "tunnels");
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const tabId = createNodeId("tunnels");
    set((state) => ({
      tabs: [
        ...state.tabs,
        {
          id: tabId,
          title: "Port Forwarding",
          kind: "tunnels",
        },
      ],
      activeTabId: tabId,
    }));
  },

  openRemoteFileInEditor: async (connectionId, profileName, remotePath) => {
    // Check if already open
    const existing = get().tabs.find(
      (t) =>
        t.kind === "editor" &&
        t.editorFile?.connectionId === connectionId &&
        t.editorFile?.remotePath === remotePath
    );
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }

    try {
      const fileData = await api.readRemoteTextFile(connectionId, remotePath);
      const parts = remotePath.split("/");
      const fileName = parts[parts.length - 1] || remotePath;
      const doc: OpenEditorDocument = {
        id: createNodeId("doc"),
        connectionId,
        profileName,
        remotePath,
        fileName,
        language: inferMonacoLanguage(fileName),
        originalContent: fileData.content,
        content: fileData.content,
        lineEnding: fileData.lineEnding,
        expectedModifiedAt: fileData.modifiedAt ?? null,
        isSaving: false,
        lastSavedAt: null,
      };
      const tabId = createNodeId("editor");
      set((state) => ({
        tabs: [
          ...state.tabs,
          {
            id: tabId,
            title: fileName,
            kind: "editor",
            editorFile: doc,
          },
        ],
        activeTabId: tabId,
      }));
    } catch (err) {
      get().addToast({
        kind: "error",
        title: "Failed to open remote file",
        message: String(err),
      });
    }
  },

  updateEditorContent: (tabId, content) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId && t.editorFile
          ? { ...t, editorFile: { ...t.editorFile, content } }
          : t
      ),
    }));
  },

  saveEditorTab: async (tabId, forceOverwrite = false) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab?.editorFile) return;
    const doc = tab.editorFile;

    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId && t.editorFile
          ? { ...t, editorFile: { ...t.editorFile, isSaving: true } }
          : t
      ),
    }));

    try {
      const normalized =
        doc.lineEnding === "crlf"
          ? doc.content.replace(/\r?\n/g, "\r\n")
          : doc.content.replace(/\r\n/g, "\n");

      const result = await api.saveRemoteTextFile(
        doc.connectionId,
        doc.remotePath,
        normalized,
        get().preferences.createRemoteBackupOnSave,
        doc.expectedModifiedAt ?? null,
        forceOverwrite
      );

      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === tabId && t.editorFile
            ? {
                ...t,
                editorFile: {
                  ...t.editorFile,
                  originalContent: normalized,
                  content: normalized,
                  expectedModifiedAt: result.modifiedAt ?? null,
                  isSaving: false,
                  lastSavedAt: new Date().toLocaleTimeString(),
                },
              }
            : t
        ),
      }));

      get().addToast({
        kind: "success",
        title: `Saved ${doc.fileName}`,
        message: result.backupPath
          ? `Remote file updated (backup: ${result.backupPath})`
          : "Remote file saved over SFTP",
      });
    } catch (err) {
      const msg = String(err);
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === tabId && t.editorFile
            ? { ...t, editorFile: { ...t.editorFile, isSaving: false } }
            : t
        ),
      }));

      if (msg.toLowerCase().includes("concurrent modification")) {
        const overwrite = window.confirm(
          `${msg}\n\nDo you want to overwrite the remote changes anyway?`
        );
        if (overwrite) {
          await get().saveEditorTab(tabId, true);
          return;
        }
      }

      get().addToast({
        kind: "error",
        title: `Failed to save ${doc.fileName}`,
        message: msg,
      });
    }
  },

  setBroadcastEnabled: (enabled) => {
    if (!enabled) {
      set({ broadcastEnabled: false });
      return;
    }
    // When user explicitly enables Broadcast Mode, select connected panes in the active tab if none selected
    const state = get();
    let targets = state.broadcastTargetPaneIds;
    const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
    if (targets.length === 0 && activeTab?.kind === "terminal" && activeTab.rootPane) {
      targets = collectLeaves(activeTab.rootPane)
        .filter((l) => l.status === "connected" && l.ptyId)
        .map((l) => l.id);
    }
    set({
      broadcastEnabled: true,
      broadcastTargetPaneIds: targets,
    });
  },

  toggleBroadcastTarget: (paneId) => {
    set((state) => {
      const exists = state.broadcastTargetPaneIds.includes(paneId);
      return {
        broadcastTargetPaneIds: exists
          ? state.broadcastTargetPaneIds.filter((id) => id !== paneId)
          : [...state.broadcastTargetPaneIds, paneId],
      };
    });
  },

  selectAllConnectedBroadcastTargets: (scope) => {
    const state = get();
    const tabsToScan =
      scope === "tab"
        ? state.tabs.filter((t) => t.id === state.activeTabId)
        : state.tabs;
    const ids: string[] = [];
    for (const t of tabsToScan) {
      if (t.kind === "terminal" && t.rootPane) {
        for (const lf of collectLeaves(t.rootPane)) {
          if (lf.status === "connected" && lf.ptyId) {
            ids.push(lf.id);
          }
        }
      }
    }
    set({ broadcastTargetPaneIds: Array.from(new Set(ids)) });
  },

  clearBroadcastTargets: () => set({ broadcastTargetPaneIds: [] }),

  getTargetBroadcastLeaves: () => {
    const state = get();
    if (!state.broadcastEnabled) return [];
    const targetSet = new Set(state.broadcastTargetPaneIds);
    const out: PaneLeaf[] = [];
    for (const t of state.tabs) {
      if (t.kind === "terminal" && t.rootPane) {
        for (const lf of collectLeaves(t.rootPane)) {
          if (targetSet.has(lf.id) && lf.status === "connected" && lf.ptyId) {
            out.push(lf);
          }
        }
      }
    }
    return out;
  },

  executeSnippetOrCommand: async (command, useBroadcast, explicitlyDestructive = false) => {
    const { detectDestructiveCommand } = await import("../lib/broadcastSafety");
    const check = detectDestructiveCommand(command);
    const isDangerous = explicitlyDestructive || check.isDestructive;
    const payload = encodeUtf8ToBase64(command.endsWith("\n") ? command : `${command}\r`);

    if (useBroadcast) {
      const targets = get().getTargetBroadcastLeaves();
      if (targets.length === 0) {
        get().addToast({
          kind: "warning",
          title: "No connected broadcast targets",
          message: "Enable Broadcast Mode and select at least one connected terminal pane.",
        });
        return;
      }

      const sendAll = async () => {
        const ptyIds = targets.map((t) => t.ptyId!).filter(Boolean);
        await api.broadcastWritePty(ptyIds, payload);
      };

      if (isDangerous && get().preferences.confirmDestructiveBroadcast) {
        set({
          destructivePrompt: {
            title: "Confirm Destructive Broadcast Execution",
            command,
            reason: check.reason ?? "Marked as potentially destructive operation",
            targetCount: targets.length,
            onConfirm: async () => {
              set({ destructivePrompt: null });
              await sendAll();
            },
          },
        });
        return;
      }

      await sendAll();
      return;
    }

    // Single active terminal pane
    const activeTab = get().tabs.find((t) => t.id === get().activeTabId);
    const leaf =
      activeTab?.kind === "terminal" && activeTab.rootPane && activeTab.activePaneId
        ? findLeaf(activeTab.rootPane, activeTab.activePaneId)
        : null;

    if (!leaf || leaf.status !== "connected" || !leaf.ptyId) {
      get().addToast({
        kind: "warning",
        title: "No active connected terminal",
        message: "Focus a connected terminal pane before executing a snippet.",
      });
      return;
    }

    const sendSingle = async () => {
      await api.writePty(leaf.ptyId!, payload);
    };

    if (isDangerous) {
      set({
        destructivePrompt: {
          title: "Confirm Destructive Command",
          command,
          reason: check.reason ?? "Marked as potentially destructive snippet",
          targetCount: 1,
          onConfirm: async () => {
            set({ destructivePrompt: null });
            await sendSingle();
          },
        },
      });
      return;
    }

    await sendSingle();
  },

  saveCurrentWorkspace: async (name) => {
    const tabsToPersist = get().tabs.filter((t) => t.kind === "terminal");
    const json = JSON.stringify(tabsToPersist);
    await api.saveWorkspace(null, name, json, true);
    await get().refreshAllData();
    get().addToast({
      kind: "success",
      title: "Workspace Saved",
      message: `Saved workspace "${name}" (${tabsToPersist.length} tabs).`,
    });
  },

  restoreWorkspace: async (workspace) => {
    try {
      const parsed = JSON.parse(workspace.layoutJson) as WorkspaceTab[];
      if (!Array.isArray(parsed) || parsed.length === 0) return;

      const hydrated: WorkspaceTab[] = parsed.map((t) => {
        if (t.kind === "terminal" && t.rootPane) {
          let tree = t.rootPane;
          for (const lf of collectLeaves(tree)) {
            tree = updateLeaf(tree, lf.id, (curr) => ({
              ...curr,
              connectionId: null,
              ptyId: null,
              status: "idle",
              errorMessage: null,
            }));
          }
          return { ...t, id: createNodeId("tab"), rootPane: tree };
        }
        return { ...t, id: createNodeId("tab") };
      });

      set({
        tabs: hydrated,
        activeTabId: hydrated[0].id,
        broadcastEnabled: false,
        broadcastTargetPaneIds: [],
      });

      // Automatically reconnect panes that have a saved profileId
      for (const tab of hydrated) {
        if (tab.kind === "terminal" && tab.rootPane) {
          for (const lf of collectLeaves(tab.rootPane)) {
            if (lf.profileId) {
              void get().connectPaneToProfile(tab.id, lf.id, lf.profileId);
            }
          }
        }
      }
    } catch (err) {
      get().addToast({
        kind: "error",
        title: "Failed to restore workspace",
        message: String(err),
      });
    }
  },

  enqueueHostKeyPrompt: (prompt) => {
    set((state) => ({
      hostKeyPrompts: [...state.hostKeyPrompts, prompt],
    }));
  },

  resolveHostKeyPrompt: async (requestId, accept) => {
    set((state) => ({
      hostKeyPrompts: state.hostKeyPrompts.filter((p) => p.requestId !== requestId),
    }));
    await api.respondHostKeyPrompt(requestId, accept);
    void get().refreshAllData();
  },

  setDestructivePrompt: (prompt) => set({ destructivePrompt: prompt }),
  setSecretPrompt: (prompt) => set({ secretPrompt: prompt }),

  handlePtyExit: (ptyId, reason) => {
    const affectedConnIds: (string | null | undefined)[] = [];
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.kind !== "terminal" || !t.rootPane) return t;
        let tree = t.rootPane;
        for (const lf of collectLeaves(tree)) {
          if (lf.ptyId === ptyId) {
            affectedConnIds.push(lf.connectionId);
            tree = updateLeaf(tree, lf.id, (curr) => ({
              ...curr,
              connectionId: null,
              ptyId: null,
              status: "disconnected",
              errorMessage: reason,
            }));
          }
        }
        return { ...t, rootPane: tree };
      }),
    }));
    void get().cleanupUnusedConnections(affectedConnIds);
  },

  cleanupUnusedConnections: async (candidateIds) => {
    const uniqueIds = Array.from(
      new Set(candidateIds.filter((id): id is string => Boolean(id)))
    );
    if (uniqueIds.length === 0) return;

    const state = get();
    const stillUsed = new Set<string>();

    for (const tab of state.tabs) {
      if (tab.kind === "terminal" && tab.rootPane) {
        for (const lf of collectLeaves(tab.rootPane)) {
          if (
            lf.connectionId &&
            (lf.status === "connected" || lf.status === "connecting")
          ) {
            stillUsed.add(lf.connectionId);
          }
        }
      } else if (tab.kind === "sftp" && tab.sftpConnectionId) {
        stillUsed.add(tab.sftpConnectionId);
      } else if (tab.kind === "editor" && tab.editorFile?.connectionId) {
        stillUsed.add(tab.editorFile.connectionId);
      }
    }

    for (const ts of Object.values(state.tunnelStatuses)) {
      if (ts.status === "active" && ts.connectionId) {
        stillUsed.add(ts.connectionId);
      }
    }

    const toDisconnect = uniqueIds.filter((id) => !stillUsed.has(id));
    if (toDisconnect.length === 0) return;

    for (const cid of toDisconnect) {
      if (isTauriRuntime()) {
        try {
          await api.disconnectSsh(cid);
        } catch {
          // ignore if already disconnected
        }
      }
    }

    set((curr) => {
      const nextSessions = { ...curr.sessions };
      const nextMetrics = { ...curr.metricsByConnection };
      for (const cid of toDisconnect) {
        delete nextSessions[cid];
        delete nextMetrics[cid];
      }
      const remainingIds = Object.keys(nextSessions);
      const nextMonitor =
        curr.selectedMonitorConnectionId && nextSessions[curr.selectedMonitorConnectionId]
          ? curr.selectedMonitorConnectionId
          : remainingIds[0] ?? null;

      return {
        sessions: nextSessions,
        metricsByConnection: nextMetrics,
        selectedMonitorConnectionId: nextMonitor,
      };
    });
  },

  handleSessionDisconnected: (connectionId, reason) => {
    set((state) => {
      const nextSessions = { ...state.sessions };
      const nextMetrics = { ...state.metricsByConnection };
      delete nextSessions[connectionId];
      delete nextMetrics[connectionId];
      const remainingIds = Object.keys(nextSessions);
      return {
        sessions: nextSessions,
        metricsByConnection: nextMetrics,
        selectedMonitorConnectionId:
          state.selectedMonitorConnectionId === connectionId
            ? remainingIds[0] ?? null
            : state.selectedMonitorConnectionId,
        tabs: state.tabs.map((t) => {
          if (t.kind !== "terminal" || !t.rootPane) return t;
          let tree = t.rootPane;
          for (const lf of collectLeaves(tree)) {
            if (lf.connectionId === connectionId) {
              tree = updateLeaf(tree, lf.id, (curr) => ({
                ...curr,
                connectionId: null,
                ptyId: null,
                status: "disconnected",
                errorMessage: reason,
              }));
            }
          }
          return { ...t, rootPane: tree };
        }),
      };
    });
    get().addToast({
      kind: "warning",
      title: "SSH Session Disconnected",
      message: reason,
    });
  },

  upsertTransferProgress: (ev) => {
    set((state) => ({
      transfers: {
        ...state.transfers,
        [ev.transferId]: ev,
      },
    }));
  },

  upsertTunnelStatus: (st) => {
    set((state) => ({
      tunnelStatuses: {
        ...state.tunnelStatuses,
        [st.tunnelId]: st,
      },
    }));
  },

  setSelectedMonitorConnection: (connectionId) =>
    set({ selectedMonitorConnectionId: connectionId }),

  addToast: (toast) => {
    const id = createNodeId("toast");
    set((state) => ({
      toasts: [...state.toasts.slice(-4), { ...toast, id }],
    }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 5500);
  },

  dismissToast: (id) => {
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },
}));
