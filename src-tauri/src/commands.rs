use crate::broadcast;
use crate::credentials;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    ActiveSessionInfo, AuthMethod, CommandSnippet, CommandSnippetInput, ConnectionHistoryEntry,
    FileEntry, KnownHostEntry, RemoteFileContent, SaveRemoteFileResult, ServerGroup, ServerMetrics,
    ServerProfile, ServerProfileInput, TunnelConfig, TunnelInput, TunnelRuntimeStatus,
    UiPreferences, WorkspaceSession,
};
use crate::monitor::MonitorManager;
use crate::pty::PtyManager;
use crate::sftp::SftpManager;
use crate::ssh::SshManager;
use crate::tunnel::TunnelManager;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use tauri::{AppHandle, State};

pub struct BackendState {
    pub db: Database,
    pub ssh: SshManager,
    pub pty: PtyManager,
    pub sftp: SftpManager,
    pub tunnel: TunnelManager,
    pub monitor: MonitorManager,
}

// ---- Server Profiles & Groups ----
#[tauri::command]
pub fn list_profiles(state: State<'_, BackendState>) -> AppResult<Vec<ServerProfile>> {
    state.db.list_profiles()
}

#[tauri::command]
pub fn save_profile(
    state: State<'_, BackendState>,
    input: ServerProfileInput,
) -> AppResult<ServerProfile> {
    if input.name.trim().is_empty() {
        return Err(AppError::Validation("Server name is required".to_string()));
    }
    if input.hostname.trim().is_empty() {
        return Err(AppError::Validation("Hostname is required".to_string()));
    }

    let existing = match &input.id {
        Some(id) => state.db.get_profile(id)?,
        None => None,
    };

    let mut has_saved_secret = existing.as_ref().map(|p| p.has_saved_secret).unwrap_or(false);
    let mut has_passphrase = existing.as_ref().map(|p| p.has_passphrase).unwrap_or(false);

    // Save profile record first so we have a stable UUID for OS credential keyring
    let prelim = state
        .db
        .upsert_profile(&input, has_passphrase, has_saved_secret)?;

    if input.clear_saved_secret.unwrap_or(false) {
        credentials::delete_all_profile_secrets(&prelim.id)?;
        has_saved_secret = false;
        has_passphrase = false;
    }

    match input.auth_method {
        AuthMethod::Password => {
            let _ = credentials::delete_secret(&prelim.id, "passphrase");
            has_passphrase = false;
            if let Some(ref pw) = input.password {
                if !pw.is_empty() {
                    credentials::store_secret(&prelim.id, "password", pw)?;
                    has_saved_secret = true;
                }
            }
        }
        AuthMethod::PrivateKey => {
            let _ = credentials::delete_secret(&prelim.id, "password");
            if let Some(ref pp) = input.passphrase {
                if !pp.is_empty() {
                    credentials::store_secret(&prelim.id, "passphrase", pp)?;
                    has_passphrase = true;
                    has_saved_secret = true;
                }
            }
        }
        AuthMethod::Agent => {
            credentials::delete_all_profile_secrets(&prelim.id)?;
            has_saved_secret = false;
            has_passphrase = false;
        }
    }

    let mut finalized_input = input;
    finalized_input.id = Some(prelim.id);
    state
        .db
        .upsert_profile(&finalized_input, has_passphrase, has_saved_secret)
}

#[tauri::command]
pub fn duplicate_profile(
    state: State<'_, BackendState>,
    profile_id: String,
) -> AppResult<ServerProfile> {
    state.db.duplicate_profile(&profile_id)
}

#[tauri::command]
pub fn delete_profile(state: State<'_, BackendState>, profile_id: String) -> AppResult<()> {
    let _ = credentials::delete_all_profile_secrets(&profile_id);
    state.db.delete_profile(&profile_id)
}

#[tauri::command]
pub fn toggle_favorite(
    state: State<'_, BackendState>,
    profile_id: String,
    is_favorite: bool,
) -> AppResult<()> {
    state.db.toggle_favorite(&profile_id, is_favorite)
}

#[tauri::command]
pub fn list_groups(state: State<'_, BackendState>) -> AppResult<Vec<ServerGroup>> {
    state.db.list_groups()
}

#[tauri::command]
pub fn save_group(
    state: State<'_, BackendState>,
    id: Option<String>,
    name: String,
    parent_id: Option<String>,
    color: Option<String>,
    sort_order: i32,
) -> AppResult<ServerGroup> {
    if name.trim().is_empty() {
        return Err(AppError::Validation("Group name is required".to_string()));
    }
    state
        .db
        .save_group(id, name.trim().to_string(), parent_id, color, sort_order)
}

#[tauri::command]
pub fn reorder_groups(
    state: State<'_, BackendState>,
    ordered_ids: Vec<String>,
    parent_id: Option<String>,
) -> AppResult<()> {
    state.db.reorder_groups(&ordered_ids, parent_id.as_deref())
}

#[tauri::command]
pub fn reorder_profiles(
    state: State<'_, BackendState>,
    ordered_ids: Vec<String>,
    group_id: Option<String>,
) -> AppResult<()> {
    state
        .db
        .reorder_profiles(&ordered_ids, group_id.as_deref())
}

#[tauri::command]
pub fn delete_group(state: State<'_, BackendState>, group_id: String) -> AppResult<()> {
    state.db.delete_group(&group_id)
}

#[tauri::command]
pub fn list_connection_history(
    state: State<'_, BackendState>,
    limit: usize,
) -> AppResult<Vec<ConnectionHistoryEntry>> {
    state.db.list_connection_history(limit.clamp(1, 200))
}

// ---- Known Hosts ----
#[tauri::command]
pub fn list_known_hosts(state: State<'_, BackendState>) -> AppResult<Vec<KnownHostEntry>> {
    state.db.list_known_hosts()
}

#[tauri::command]
pub fn delete_known_host(state: State<'_, BackendState>, id: String) -> AppResult<()> {
    state.db.delete_known_host(&id)
}

#[tauri::command]
pub fn respond_host_key_prompt(
    state: State<'_, BackendState>,
    request_id: String,
    accept: bool,
) -> AppResult<()> {
    state.ssh.respond_host_key(&request_id, accept)
}

// ---- SSH Sessions & PTY ----
#[tauri::command]
pub async fn connect_ssh(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    profile_id: String,
    password_override: Option<String>,
    passphrase_override: Option<String>,
) -> AppResult<ActiveSessionInfo> {
    let info = state
        .ssh
        .connect_profile(
            app_handle.clone(),
            &profile_id,
            password_override,
            passphrase_override,
        )
        .await?;

    // Auto-start any tunnels configured for this profile
    state
        .tunnel
        .start_auto_tunnels_for_profile(&app_handle, &state.ssh, &profile_id, &info.connection_id)
        .await;

    Ok(info)
}

#[tauri::command]
pub async fn disconnect_ssh(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    connection_id: String,
) -> AppResult<()> {
    state.pty.close_all_for_connection(&connection_id).await;
    state
        .tunnel
        .stop_all_for_connection(&app_handle, &connection_id)
        .await;
    state.monitor.remove_connection(&connection_id);
    state.ssh.disconnect(&connection_id).await
}

#[tauri::command]
pub async fn list_active_sessions(
    state: State<'_, BackendState>,
) -> AppResult<Vec<ActiveSessionInfo>> {
    Ok(state.ssh.list_active_sessions().await)
}

#[tauri::command]
pub async fn open_pty(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    connection_id: String,
    cols: u32,
    rows: u32,
) -> AppResult<String> {
    state
        .pty
        .open_pty(app_handle, &state.ssh, &connection_id, cols, rows)
        .await
}

#[tauri::command]
pub async fn write_pty(
    state: State<'_, BackendState>,
    pty_id: String,
    data_base64: String,
) -> AppResult<()> {
    let decoded = BASE64_STANDARD
        .decode(&data_base64)
        .map_err(|e| AppError::Validation(format!("Invalid base64 PTY input: {e}")))?;
    state.pty.write_pty(&pty_id, decoded).await
}

#[tauri::command]
pub async fn resize_pty(
    state: State<'_, BackendState>,
    pty_id: String,
    cols: u32,
    rows: u32,
) -> AppResult<()> {
    state.pty.resize_pty(&pty_id, cols, rows).await
}

#[tauri::command]
pub async fn close_pty(state: State<'_, BackendState>, pty_id: String) -> AppResult<()> {
    state.pty.close_pty(&pty_id).await
}

#[tauri::command]
pub async fn broadcast_write_pty(
    state: State<'_, BackendState>,
    pty_ids: Vec<String>,
    data_base64: String,
) -> AppResult<usize> {
    let decoded = BASE64_STANDARD
        .decode(&data_base64)
        .map_err(|e| AppError::Validation(format!("Invalid base64 broadcast input: {e}")))?;
    broadcast::broadcast_to_ptys(&state.pty, &pty_ids, &decoded).await
}

// ---- Local & SFTP File Operations ----
#[tauri::command]
pub fn get_local_home_dir() -> AppResult<String> {
    SftpManager::get_local_home_dir()
}

#[tauri::command]
pub fn list_local_dir(path: String) -> AppResult<Vec<FileEntry>> {
    SftpManager::list_local_dir(&path)
}

#[tauri::command]
pub fn create_local_dir(path: String) -> AppResult<()> {
    SftpManager::create_local_dir(&path)
}

#[tauri::command]
pub fn rename_local_item(old_path: String, new_path: String) -> AppResult<()> {
    SftpManager::rename_local_item(&old_path, &new_path)
}

#[tauri::command]
pub fn delete_local_item(path: String) -> AppResult<()> {
    SftpManager::delete_local_item(&path)
}

#[tauri::command]
pub async fn sftp_get_home_dir(
    state: State<'_, BackendState>,
    connection_id: String,
) -> AppResult<String> {
    state.sftp.get_remote_home_dir(&state.ssh, &connection_id).await
}

#[tauri::command]
pub async fn sftp_list_dir(
    state: State<'_, BackendState>,
    connection_id: String,
    path: String,
) -> AppResult<Vec<FileEntry>> {
    state
        .sftp
        .list_remote_dir(&state.ssh, &connection_id, &path)
        .await
}

#[tauri::command]
pub async fn sftp_create_dir(
    state: State<'_, BackendState>,
    connection_id: String,
    path: String,
) -> AppResult<()> {
    state
        .sftp
        .create_remote_dir(&state.ssh, &connection_id, &path)
        .await
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, BackendState>,
    connection_id: String,
    old_path: String,
    new_path: String,
) -> AppResult<()> {
    state
        .sftp
        .rename_remote(&state.ssh, &connection_id, &old_path, &new_path)
        .await
}

#[tauri::command]
pub async fn sftp_copy_file(
    state: State<'_, BackendState>,
    connection_id: String,
    source_path: String,
    dest_path: String,
) -> AppResult<()> {
    state
        .sftp
        .copy_remote_file(&state.ssh, &connection_id, &source_path, &dest_path)
        .await
}

#[tauri::command]
pub async fn sftp_delete(
    state: State<'_, BackendState>,
    connection_id: String,
    path: String,
    is_dir: bool,
) -> AppResult<()> {
    state
        .sftp
        .delete_remote(&state.ssh, &connection_id, &path, is_dir)
        .await
}

#[tauri::command]
pub async fn sftp_chmod(
    state: State<'_, BackendState>,
    connection_id: String,
    path: String,
    mode: u32,
) -> AppResult<()> {
    state
        .sftp
        .chmod_remote(&state.ssh, &connection_id, &path, mode)
        .await
}

#[tauri::command]
pub async fn sftp_chown(
    state: State<'_, BackendState>,
    connection_id: String,
    path: String,
    uid: u32,
    gid: u32,
) -> AppResult<()> {
    state
        .sftp
        .chown_remote(&state.ssh, &connection_id, &path, uid, gid)
        .await
}

#[tauri::command]
pub async fn sftp_upload_file(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    transfer_id: String,
    connection_id: String,
    local_path: String,
    remote_path: String,
) -> AppResult<()> {
    state
        .sftp
        .upload_file(
            app_handle,
            &state.ssh,
            transfer_id,
            &connection_id,
            &local_path,
            &remote_path,
        )
        .await
}

#[tauri::command]
pub async fn sftp_download_file(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    transfer_id: String,
    connection_id: String,
    remote_path: String,
    local_path: String,
) -> AppResult<()> {
    state
        .sftp
        .download_file(
            app_handle,
            &state.ssh,
            transfer_id,
            &connection_id,
            &remote_path,
            &local_path,
        )
        .await
}

#[tauri::command]
pub fn sftp_cancel_transfer(
    state: State<'_, BackendState>,
    transfer_id: String,
) -> AppResult<()> {
    state.sftp.cancel_transfer(&transfer_id)
}

// ---- Remote Text Editor ----
#[tauri::command]
pub async fn sftp_read_text_file(
    state: State<'_, BackendState>,
    connection_id: String,
    remote_path: String,
) -> AppResult<RemoteFileContent> {
    state
        .sftp
        .read_remote_text_file(&state.ssh, &connection_id, &remote_path)
        .await
}

#[tauri::command]
pub async fn sftp_save_text_file(
    state: State<'_, BackendState>,
    connection_id: String,
    remote_path: String,
    content: String,
    create_backup: bool,
    expected_modified_at: Option<i64>,
    force_overwrite: bool,
) -> AppResult<SaveRemoteFileResult> {
    state
        .sftp
        .save_remote_text_file(
            &state.ssh,
            &connection_id,
            &remote_path,
            &content,
            create_backup,
            expected_modified_at,
            force_overwrite,
        )
        .await
}

// ---- Port Forwarding Tunnels ----
#[tauri::command]
pub fn list_tunnels(state: State<'_, BackendState>) -> AppResult<Vec<TunnelConfig>> {
    state.db.list_tunnels()
}

#[tauri::command]
pub fn save_tunnel(
    state: State<'_, BackendState>,
    input: TunnelInput,
) -> AppResult<TunnelConfig> {
    if input.name.trim().is_empty() {
        return Err(AppError::Validation("Tunnel name is required".to_string()));
    }
    if input.local_port == 0 {
        return Err(AppError::Validation("Port must be between 1 and 65535".to_string()));
    }
    state.db.upsert_tunnel(&input)
}

#[tauri::command]
pub async fn delete_tunnel(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    tunnel_id: String,
) -> AppResult<()> {
    let _ = state
        .tunnel
        .stop_tunnel(&app_handle, &state.ssh, &tunnel_id)
        .await;
    state.db.delete_tunnel(&tunnel_id)
}

#[tauri::command]
pub async fn start_tunnel(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    tunnel_id: String,
    connection_id: Option<String>,
) -> AppResult<TunnelRuntimeStatus> {
    state
        .tunnel
        .start_tunnel(app_handle, state.ssh.clone(), &tunnel_id, connection_id)
        .await
}

#[tauri::command]
pub async fn stop_tunnel(
    app_handle: AppHandle,
    state: State<'_, BackendState>,
    tunnel_id: String,
) -> AppResult<()> {
    state
        .tunnel
        .stop_tunnel(&app_handle, &state.ssh, &tunnel_id)
        .await
}

#[tauri::command]
pub async fn list_tunnel_statuses(
    state: State<'_, BackendState>,
) -> AppResult<Vec<TunnelRuntimeStatus>> {
    state.tunnel.list_statuses().await
}

// ---- Server Monitoring ----
#[tauri::command]
pub async fn poll_server_metrics(
    state: State<'_, BackendState>,
    connection_id: String,
) -> AppResult<ServerMetrics> {
    state.monitor.poll_metrics(&state.ssh, &connection_id).await
}

// ---- Command Snippets ----
#[tauri::command]
pub fn list_snippets(state: State<'_, BackendState>) -> AppResult<Vec<CommandSnippet>> {
    state.db.list_snippets()
}

#[tauri::command]
pub fn save_snippet(
    state: State<'_, BackendState>,
    input: CommandSnippetInput,
) -> AppResult<CommandSnippet> {
    if input.name.trim().is_empty() || input.command.trim().is_empty() {
        return Err(AppError::Validation(
            "Snippet name and command are required".to_string(),
        ));
    }
    state.db.upsert_snippet(&input)
}

#[tauri::command]
pub fn delete_snippet(state: State<'_, BackendState>, snippet_id: String) -> AppResult<()> {
    state.db.delete_snippet(&snippet_id)
}

// ---- Workspace Sessions & Preferences ----
#[tauri::command]
pub fn list_workspaces(state: State<'_, BackendState>) -> AppResult<Vec<WorkspaceSession>> {
    state.db.list_workspaces()
}

#[tauri::command]
pub fn save_workspace(
    state: State<'_, BackendState>,
    id: Option<String>,
    name: String,
    layout_json: String,
    is_last_active: bool,
) -> AppResult<WorkspaceSession> {
    state
        .db
        .save_workspace(id, name, layout_json, is_last_active)
}

#[tauri::command]
pub fn delete_workspace(state: State<'_, BackendState>, workspace_id: String) -> AppResult<()> {
    state.db.delete_workspace(&workspace_id)
}

#[tauri::command]
pub fn get_preferences(state: State<'_, BackendState>) -> AppResult<UiPreferences> {
    state.db.get_preferences()
}

#[tauri::command]
pub fn save_preferences(
    state: State<'_, BackendState>,
    preferences: UiPreferences,
) -> AppResult<()> {
    state.db.save_preferences(&preferences)
}
