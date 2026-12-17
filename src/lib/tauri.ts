import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import type {
  ActiveSessionInfo,
  CommandSnippet,
  CommandSnippetInput,
  ConnectionHistoryEntry,
  FileEntry,
  HostKeyPromptPayload,
  KnownHostEntry,
  PtyExitPayload,
  PtyOutputPayload,
  RemoteFileContent,
  SaveRemoteFileResult,
  ServerGroup,
  ServerMetrics,
  ServerProfile,
  ServerProfileInput,
  TransferProgressEvent,
  TunnelConfig,
  TunnelInput,
  TunnelRuntimeStatus,
  UiPreferences,
  WorkspaceSession,
} from "../types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const api = {
  // ---- Server Profiles & Groups ----
  listProfiles: () => invoke<ServerProfile[]>("list_profiles"),
  saveProfile: (input: ServerProfileInput) => invoke<ServerProfile>("save_profile", { input }),
  duplicateProfile: (profileId: string) => invoke<ServerProfile>("duplicate_profile", { profileId }),
  deleteProfile: (profileId: string) => invoke<void>("delete_profile", { profileId }),
  toggleFavorite: (profileId: string, isFavorite: boolean) =>
    invoke<void>("toggle_favorite", { profileId, isFavorite }),

  listGroups: () => invoke<ServerGroup[]>("list_groups"),
  saveGroup: (
    id: string | null,
    name: string,
    parentId: string | null,
    color: string | null,
    sortOrder: number
  ) => invoke<ServerGroup>("save_group", { id, name, parentId, color, sortOrder }),
  reorderGroups: (orderedIds: string[], parentId: string | null) =>
    invoke<void>("reorder_groups", { orderedIds, parentId }),
  reorderProfiles: (orderedIds: string[], groupId: string | null) =>
    invoke<void>("reorder_profiles", { orderedIds, groupId }),
  deleteGroup: (groupId: string) => invoke<void>("delete_group", { groupId }),

  listConnectionHistory: (limit = 50) =>
    invoke<ConnectionHistoryEntry[]>("list_connection_history", { limit }),

  // ---- Known Hosts & Host Key Prompt ----
  listKnownHosts: () => invoke<KnownHostEntry[]>("list_known_hosts"),
  deleteKnownHost: (id: string) => invoke<void>("delete_known_host", { id }),
  respondHostKeyPrompt: (requestId: string, accept: boolean) =>
    invoke<void>("respond_host_key_prompt", { requestId, accept }),

  // ---- SSH Connections & PTY ----
  connectSsh: (profileId: string, passwordOverride?: string | null, passphraseOverride?: string | null) =>
    invoke<ActiveSessionInfo>("connect_ssh", {
      profileId,
      passwordOverride: passwordOverride ?? null,
      passphraseOverride: passphraseOverride ?? null,
    }),
  disconnectSsh: (connectionId: string) => invoke<void>("disconnect_ssh", { connectionId }),
  listActiveSessions: () => invoke<ActiveSessionInfo[]>("list_active_sessions"),

  openPty: (connectionId: string, cols: number, rows: number) =>
    invoke<string>("open_pty", { connectionId, cols, rows }),
  writePty: (ptyId: string, dataBase64: string) =>
    invoke<void>("write_pty", { ptyId, dataBase64 }),
  resizePty: (ptyId: string, cols: number, rows: number) =>
    invoke<void>("resize_pty", { ptyId, cols, rows }),
  closePty: (ptyId: string) => invoke<void>("close_pty", { ptyId }),

  // ---- Broadcast Input ----
  broadcastWritePty: (ptyIds: string[], dataBase64: string) =>
    invoke<number>("broadcast_write_pty", { ptyIds, dataBase64 }),

  // ---- SFTP & Local Filesystem ----
  getLocalHomeDir: () => invoke<string>("get_local_home_dir"),
  listLocalDir: (path: string) => invoke<FileEntry[]>("list_local_dir", { path }),
  createLocalDir: (path: string) => invoke<void>("create_local_dir", { path }),
  renameLocalItem: (oldPath: string, newPath: string) =>
    invoke<void>("rename_local_item", { oldPath, newPath }),
  deleteLocalItem: (path: string) => invoke<void>("delete_local_item", { path }),

  getRemoteHomeDir: (connectionId: string) =>
    invoke<string>("sftp_get_home_dir", { connectionId }),
  listRemoteDir: (connectionId: string, path: string) =>
    invoke<FileEntry[]>("sftp_list_dir", { connectionId, path }),
  createRemoteDir: (connectionId: string, path: string) =>
    invoke<void>("sftp_create_dir", { connectionId, path }),
  renameRemoteItem: (connectionId: string, oldPath: string, newPath: string) =>
    invoke<void>("sftp_rename", { connectionId, oldPath, newPath }),
  copyRemoteFile: (connectionId: string, sourcePath: string, destPath: string) =>
    invoke<void>("sftp_copy_file", { connectionId, sourcePath, destPath }),
  deleteRemoteItem: (connectionId: string, path: string, isDir: boolean) =>
    invoke<void>("sftp_delete", { connectionId, path, isDir }),
  chmodRemoteItem: (connectionId: string, path: string, mode: number) =>
    invoke<void>("sftp_chmod", { connectionId, path, mode }),
  chownRemoteItem: (connectionId: string, path: string, uid: number, gid: number) =>
    invoke<void>("sftp_chown", { connectionId, path, uid, gid }),

  uploadFile: (
    transferId: string,
    connectionId: string,
    localPath: string,
    remotePath: string
  ) => invoke<void>("sftp_upload_file", { transferId, connectionId, localPath, remotePath }),
  downloadFile: (
    transferId: string,
    connectionId: string,
    remotePath: string,
    localPath: string
  ) => invoke<void>("sftp_download_file", { transferId, connectionId, remotePath, localPath }),
  cancelTransfer: (transferId: string) => invoke<void>("sftp_cancel_transfer", { transferId }),

  // ---- Remote Text Editor ----
  readRemoteTextFile: (connectionId: string, remotePath: string) =>
    invoke<RemoteFileContent>("sftp_read_text_file", { connectionId, remotePath }),
  saveRemoteTextFile: (
    connectionId: string,
    remotePath: string,
    content: string,
    createBackup: boolean,
    expectedModifiedAt: number | null,
    forceOverwrite: boolean
  ) =>
    invoke<SaveRemoteFileResult>("sftp_save_text_file", {
      connectionId,
      remotePath,
      content,
      createBackup,
      expectedModifiedAt,
      forceOverwrite,
    }),

  // ---- SSH Port Forwarding ----
  listTunnels: () => invoke<TunnelConfig[]>("list_tunnels"),
  saveTunnel: (input: TunnelInput) => invoke<TunnelConfig>("save_tunnel", { input }),
  deleteTunnel: (tunnelId: string) => invoke<void>("delete_tunnel", { tunnelId }),
  startTunnel: (tunnelId: string, connectionId?: string | null) =>
    invoke<TunnelRuntimeStatus>("start_tunnel", {
      tunnelId,
      connectionId: connectionId ?? null,
    }),
  stopTunnel: (tunnelId: string) => invoke<void>("stop_tunnel", { tunnelId }),
  listTunnelStatuses: () => invoke<TunnelRuntimeStatus[]>("list_tunnel_statuses"),

  // ---- Server Monitoring ----
  pollServerMetrics: (connectionId: string) =>
    invoke<ServerMetrics>("poll_server_metrics", { connectionId }),

  // ---- Command Snippets ----
  listSnippets: () => invoke<CommandSnippet[]>("list_snippets"),
  saveSnippet: (input: CommandSnippetInput) => invoke<CommandSnippet>("save_snippet", { input }),
  deleteSnippet: (snippetId: string) => invoke<void>("delete_snippet", { snippetId }),

  // ---- Workspace Sessions & Preferences ----
  listWorkspaces: () => invoke<WorkspaceSession[]>("list_workspaces"),
  saveWorkspace: (
    id: string | null,
    name: string,
    layoutJson: string,
    isLastActive: boolean
  ) => invoke<WorkspaceSession>("save_workspace", { id, name, layoutJson, isLastActive }),
  deleteWorkspace: (workspaceId: string) => invoke<void>("delete_workspace", { workspaceId }),

  getPreferences: () => invoke<UiPreferences>("get_preferences"),
  savePreferences: (preferences: UiPreferences) =>
    invoke<void>("save_preferences", { preferences }),

  // ---- Event Subscriptions ----
  onPtyOutput: (cb: (payload: PtyOutputPayload) => void): Promise<UnlistenFn> =>
    listen<PtyOutputPayload>("pty://output", (e) => cb(e.payload)),
  onPtyExit: (cb: (payload: PtyExitPayload) => void): Promise<UnlistenFn> =>
    listen<PtyExitPayload>("pty://exit", (e) => cb(e.payload)),
  onHostKeyPrompt: (cb: (payload: HostKeyPromptPayload) => void): Promise<UnlistenFn> =>
    listen<HostKeyPromptPayload>("ssh://host-key-prompt", (e) => cb(e.payload)),
  onSessionDisconnected: (cb: (payload: { connectionId: string; reason: string }) => void): Promise<UnlistenFn> =>
    listen<{ connectionId: string; reason: string }>("ssh://disconnected", (e) => cb(e.payload)),
  onTransferProgress: (cb: (payload: TransferProgressEvent) => void): Promise<UnlistenFn> =>
    listen<TransferProgressEvent>("sftp://transfer-progress", (e) => cb(e.payload)),
  onTunnelStatus: (cb: (payload: TunnelRuntimeStatus) => void): Promise<UnlistenFn> =>
    listen<TunnelRuntimeStatus>("tunnel://status", (e) => cb(e.payload)),
};
