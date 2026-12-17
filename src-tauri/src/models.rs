use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AuthMethod {
    Password,
    PrivateKey,
    Agent,
}

impl AuthMethod {
    pub fn as_str(&self) -> &'static str {
        match self {
            AuthMethod::Password => "password",
            AuthMethod::PrivateKey => "privateKey",
            AuthMethod::Agent => "agent",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s {
            "privateKey" => AuthMethod::PrivateKey,
            "agent" => AuthMethod::Agent,
            _ => AuthMethod::Password,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProfile {
    pub id: String,
    pub name: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub auth_method: AuthMethod,
    pub private_key_path: Option<String>,
    pub has_passphrase: bool,
    pub has_saved_secret: bool,
    pub group_id: Option<String>,
    pub is_favorite: bool,
    pub timeout_secs: u64,
    pub color_tag: Option<String>,
    pub sort_order: i32,
    pub created_at: String,
    pub updated_at: String,
    pub last_connected_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProfileInput {
    pub id: Option<String>,
    pub name: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub auth_method: AuthMethod,
    pub password: Option<String>,
    pub private_key_path: Option<String>,
    pub passphrase: Option<String>,
    pub clear_saved_secret: Option<bool>,
    pub group_id: Option<String>,
    pub is_favorite: bool,
    pub timeout_secs: u64,
    pub color_tag: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerGroup {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub color: Option<String>,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionHistoryEntry {
    pub id: String,
    pub profile_id: String,
    pub profile_name: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub status: String,
    pub connected_at: String,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostEntry {
    pub id: String,
    pub hostname: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    pub public_key_base64: String,
    pub first_seen_at: String,
    pub last_seen_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyPromptPayload {
    pub request_id: String,
    pub hostname: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    pub status: String, // "unknown" | "changed"
    pub previous_fingerprint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveSessionInfo {
    pub connection_id: String,
    pub profile_id: String,
    pub profile_name: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub status: String,
    pub connected_at: String,
    pub active_pty_count: usize,
    pub active_tunnel_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyOutputPayload {
    pub pty_id: String,
    pub connection_id: String,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyExitPayload {
    pub pty_id: String,
    pub connection_id: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TunnelType {
    Local,
    Remote,
    Dynamic,
}

impl TunnelType {
    pub fn as_str(&self) -> &'static str {
        match self {
            TunnelType::Local => "local",
            TunnelType::Remote => "remote",
            TunnelType::Dynamic => "dynamic",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s {
            "remote" => TunnelType::Remote,
            "dynamic" => TunnelType::Dynamic,
            _ => TunnelType::Local,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelConfig {
    pub id: String,
    pub name: String,
    pub profile_id: String,
    pub tunnel_type: TunnelType,
    pub local_bind_address: String,
    pub local_port: u16,
    pub destination_host: Option<String>,
    pub destination_port: Option<u16>,
    pub remote_bind_address: Option<String>,
    pub auto_start: bool,
    pub auto_reconnect: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelInput {
    pub id: Option<String>,
    pub name: String,
    pub profile_id: String,
    pub tunnel_type: TunnelType,
    pub local_bind_address: String,
    pub local_port: u16,
    pub destination_host: Option<String>,
    pub destination_port: Option<u16>,
    pub remote_bind_address: Option<String>,
    pub auto_start: bool,
    pub auto_reconnect: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelRuntimeStatus {
    pub tunnel_id: String,
    pub connection_id: Option<String>,
    pub status: String,
    pub active_connections: usize,
    pub bytes_transferred: u64,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified_at: Option<i64>,
    pub permissions: Option<u32>,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgressEvent {
    pub transfer_id: String,
    pub connection_id: String,
    pub direction: String,
    pub file_name: String,
    pub source_path: String,
    pub destination_path: String,
    pub bytes_transferred: u64,
    pub total_bytes: u64,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFileContent {
    pub path: String,
    pub content: String,
    pub encoding: String,
    pub line_ending: String,
    pub modified_at: Option<i64>,
    pub permissions: Option<u32>,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveRemoteFileResult {
    pub path: String,
    pub modified_at: Option<i64>,
    pub backup_path: Option<String>,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerMetrics {
    pub connection_id: String,
    pub timestamp_ms: i64,
    pub cpu_percent: Option<f64>,
    pub ram_used_bytes: Option<u64>,
    pub ram_total_bytes: Option<u64>,
    pub disk_used_bytes: Option<u64>,
    pub disk_total_bytes: Option<u64>,
    pub net_rx_bytes_per_sec: Option<f64>,
    pub net_tx_bytes_per_sec: Option<f64>,
    pub uptime_secs: Option<u64>,
    pub load_avg: Option<[f64; 3]>,
    pub hostname: Option<String>,
    pub os_info: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandSnippet {
    pub id: String,
    pub name: String,
    pub category: String,
    pub command: String,
    pub description: Option<String>,
    pub is_destructive: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandSnippetInput {
    pub id: Option<String>,
    pub name: String,
    pub category: String,
    pub command: String,
    pub description: Option<String>,
    pub is_destructive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSession {
    pub id: String,
    pub name: String,
    pub layout_json: String,
    pub is_last_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiPreferences {
    pub terminal_theme: String,
    pub terminal_font_family: String,
    pub terminal_font_size: u16,
    pub monitoring_interval_secs: u64,
    pub monitoring_enabled: bool,
    pub sidebar_collapsed: bool,
    pub bottom_panel_expanded: bool,
    pub confirm_destructive_broadcast: bool,
    pub create_remote_backup_on_save: bool,
}

impl Default for UiPreferences {
    fn default() -> Self {
        Self {
            terminal_theme: "obsidian".to_string(),
            terminal_font_family: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace".to_string(),
            terminal_font_size: 14,
            monitoring_interval_secs: 3,
            monitoring_enabled: true,
            sidebar_collapsed: false,
            bottom_panel_expanded: true,
            confirm_destructive_broadcast: true,
            create_remote_backup_on_save: true,
        }
    }
}
