pub mod broadcast;
pub mod commands;
pub mod credentials;
pub mod db;
pub mod error;
pub mod models;
pub mod monitor;
pub mod pty;
pub mod sftp;
pub mod ssh;
pub mod tunnel;

use commands::BackendState;
use db::Database;
use monitor::MonitorManager;
use pty::PtyManager;
use sftp::SftpManager;
use ssh::SshManager;
use tauri::Manager;
use tunnel::TunnelManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("mrixterm"));
            std::fs::create_dir_all(&app_data_dir)?;
            let db_path = app_data_dir.join("mrixterm.sqlite3");

            let db = Database::open(&db_path)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;

            let ssh = SshManager::new(db.clone());
            let pty = PtyManager::new();
            let sftp = SftpManager::new();
            let tunnel = TunnelManager::new(db.clone());
            let monitor = MonitorManager::new();

            app.manage(BackendState {
                db,
                ssh,
                pty,
                sftp,
                tunnel,
                monitor,
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_profiles,
            commands::save_profile,
            commands::duplicate_profile,
            commands::delete_profile,
            commands::toggle_favorite,
            commands::list_groups,
            commands::save_group,
            commands::reorder_groups,
            commands::reorder_profiles,
            commands::delete_group,
            commands::list_connection_history,
            commands::list_known_hosts,
            commands::delete_known_host,
            commands::respond_host_key_prompt,
            commands::connect_ssh,
            commands::disconnect_ssh,
            commands::list_active_sessions,
            commands::open_pty,
            commands::write_pty,
            commands::resize_pty,
            commands::close_pty,
            commands::broadcast_write_pty,
            commands::get_local_home_dir,
            commands::list_local_dir,
            commands::create_local_dir,
            commands::rename_local_item,
            commands::delete_local_item,
            commands::sftp_get_home_dir,
            commands::sftp_list_dir,
            commands::sftp_create_dir,
            commands::sftp_rename,
            commands::sftp_copy_file,
            commands::sftp_delete,
            commands::sftp_chmod,
            commands::sftp_chown,
            commands::sftp_upload_file,
            commands::sftp_download_file,
            commands::sftp_cancel_transfer,
            commands::sftp_read_text_file,
            commands::sftp_save_text_file,
            commands::list_tunnels,
            commands::save_tunnel,
            commands::delete_tunnel,
            commands::start_tunnel,
            commands::stop_tunnel,
            commands::list_tunnel_statuses,
            commands::poll_server_metrics,
            commands::list_snippets,
            commands::save_snippet,
            commands::delete_snippet,
            commands::list_workspaces,
            commands::save_workspace,
            commands::delete_workspace,
            commands::get_preferences,
            commands::save_preferences,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MRIXTERM desktop application");
}
