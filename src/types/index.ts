export type AuthMethod = "password" | "privateKey" | "agent";

export interface ServerProfile {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  authMethod: AuthMethod;
  privateKeyPath?: string | null;
  hasPassphrase: boolean;
  hasSavedSecret: boolean;
  groupId?: string | null;
  isFavorite: boolean;
  timeoutSecs: number;
  colorTag?: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string | null;
}

export interface ServerProfileInput {
  id?: string | null;
  name: string;
  hostname: string;
  port: number;
  username: string;
  authMethod: AuthMethod;
  password?: string | null;
  privateKeyPath?: string | null;
  passphrase?: string | null;
  clearSavedSecret?: boolean;
  groupId?: string | null;
  isFavorite: boolean;
  timeoutSecs: number;
  colorTag?: string | null;
}

export interface ServerGroup {
  id: string;
  name: string;
  parentId?: string | null;
  color?: string | null;
  sortOrder: number;
}

export interface ConnectionHistoryEntry {
  id: string;
  profileId: string;
  profileName: string;
  hostname: string;
  port: number;
  username: string;
  status: string;
  connectedAt: string;
  errorMessage?: string | null;
}

export interface KnownHostEntry {
  id: string;
  hostname: string;
  port: number;
  keyType: string;
  fingerprint: string;
  publicKeyBase64: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface HostKeyPromptPayload {
  requestId: string;
  hostname: string;
  port: number;
  keyType: string;
  fingerprint: string;
  status: "unknown" | "changed";
  previousFingerprint?: string | null;
}

export interface ActiveSessionInfo {
  connectionId: string;
  profileId: string;
  profileName: string;
  hostname: string;
  port: number;
  username: string;
  status: "connecting" | "connected" | "disconnected" | "error";
  connectedAt: string;
  activePtyCount: number;
  activeTunnelCount: number;
}

export interface PtyOutputPayload {
  ptyId: string;
  connectionId: string;
  dataBase64: string;
}

export interface PtyExitPayload {
  ptyId: string;
  connectionId: string;
  reason: string;
}

export type TunnelType = "local" | "remote" | "dynamic";

export interface TunnelConfig {
  id: string;
  name: string;
  profileId: string;
  tunnelType: TunnelType;
  localBindAddress: string;
  localPort: number;
  destinationHost?: string | null;
  destinationPort?: number | null;
  remoteBindAddress?: string | null;
  autoStart: boolean;
  autoReconnect: boolean;
  createdAt: string;
}

export interface TunnelInput {
  id?: string | null;
  name: string;
  profileId: string;
  tunnelType: TunnelType;
  localBindAddress: string;
  localPort: number;
  destinationHost?: string | null;
  destinationPort?: number | null;
  remoteBindAddress?: string | null;
  autoStart: boolean;
  autoReconnect: boolean;
}

export interface TunnelRuntimeStatus {
  tunnelId: string;
  connectionId?: string | null;
  status: "stopped" | "starting" | "active" | "error" | "reconnecting";
  activeConnections: number;
  bytesTransferred: number;
  errorMessage?: string | null;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  modifiedAt?: number | null;
  permissions?: number | null;
  uid?: number | null;
  gid?: number | null;
}

export interface TransferProgressEvent {
  transferId: string;
  connectionId: string;
  direction: "upload" | "download";
  fileName: string;
  sourcePath: string;
  destinationPath: string;
  bytesTransferred: number;
  totalBytes: number;
  status: "queued" | "transferring" | "completed" | "cancelled" | "error";
  error?: string | null;
}

export interface RemoteFileContent {
  path: string;
  content: string;
  encoding: string;
  lineEnding: "lf" | "crlf";
  modifiedAt?: number | null;
  permissions?: number | null;
  size: number;
}

export interface SaveRemoteFileResult {
  path: string;
  modifiedAt?: number | null;
  backupPath?: string | null;
  size: number;
}

export interface ServerMetrics {
  connectionId: string;
  timestampMs: number;
  cpuPercent?: number | null;
  ramUsedBytes?: number | null;
  ramTotalBytes?: number | null;
  diskUsedBytes?: number | null;
  diskTotalBytes?: number | null;
  netRxBytesPerSec?: number | null;
  netTxBytesPerSec?: number | null;
  uptimeSecs?: number | null;
  loadAvg?: [number, number, number] | null;
  hostname?: string | null;
  osInfo?: string | null;
}

export interface CommandSnippet {
  id: string;
  name: string;
  category: string;
  command: string;
  description?: string | null;
  isDestructive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommandSnippetInput {
  id?: string | null;
  name: string;
  category: string;
  command: string;
  description?: string | null;
  isDestructive: boolean;
}

export interface WorkspaceSession {
  id: string;
  name: string;
  layoutJson: string;
  isLastActive: boolean;
  updatedAt: string;
}

export interface UiPreferences {
  terminalTheme: string;
  terminalFontFamily: string;
  terminalFontSize: number;
  monitoringIntervalSecs: number;
  monitoringEnabled: boolean;
  sidebarCollapsed: boolean;
  bottomPanelExpanded: boolean;
  confirmDestructiveBroadcast: boolean;
  createRemoteBackupOnSave: boolean;
}

// ---- Terminal Layout & Tabs ----
export type SplitDirection = "horizontal" | "vertical";

export interface PaneLeaf {
  kind: "leaf";
  id: string;
  profileId?: string | null;
  connectionId?: string | null;
  ptyId?: string | null;
  title: string;
  status: "idle" | "connecting" | "connected" | "disconnected" | "error";
  errorMessage?: string | null;
}

export interface PaneSplit {
  kind: "split";
  id: string;
  direction: SplitDirection;
  ratio: number; // 0.15 .. 0.85
  first: PaneNode;
  second: PaneNode;
}

export type PaneNode = PaneLeaf | PaneSplit;

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: "terminal" | "sftp" | "editor" | "tunnels";
  rootPane?: PaneNode;
  activePaneId?: string;
  // For SFTP tab
  sftpConnectionId?: string | null;
  // For Editor tab
  editorFile?: OpenEditorDocument;
}

export interface OpenEditorDocument {
  id: string;
  connectionId: string;
  profileName: string;
  remotePath: string;
  fileName: string;
  language: string;
  originalContent: string;
  content: string;
  lineEnding: "lf" | "crlf";
  expectedModifiedAt?: number | null;
  isSaving: boolean;
  lastSavedAt?: string | null;
}

export type SidebarSection =
  | "servers"
  | "groups"
  | "favorites"
  | "recent"
  | "sftp"
  | "tunnels"
  | "snippets"
  | "workspaces"
  | "settings";
