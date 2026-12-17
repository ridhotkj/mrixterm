use crate::error::{AppError, AppResult};
use crate::models::{
    FileEntry, RemoteFileContent, SaveRemoteFileResult, TransferProgressEvent,
};
use crate::ssh::SshManager;
use parking_lot::Mutex;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::FileAttributes;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const MAX_EDITOR_FILE_BYTES: u64 = 10 * 1024 * 1024; // 10 MB safeguard for text editor
const TRANSFER_CHUNK_SIZE: usize = 64 * 1024; // 64 KiB streaming chunks

#[derive(Clone)]
pub struct SftpManager {
    cancel_flags: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl SftpManager {
    pub fn new() -> Self {
        Self {
            cancel_flags: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn validate_remote_path(path: &str) -> AppResult<String> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Remote path cannot be empty".to_string()));
        }
        if trimmed.contains('\0') {
            return Err(AppError::Validation(
                "Remote path contains invalid null byte".to_string(),
            ));
        }
        Ok(trimmed.replace('\\', "/"))
    }

    pub fn validate_local_path(path: &str) -> AppResult<PathBuf> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Local path cannot be empty".to_string()));
        }
        if trimmed.contains('\0') {
            return Err(AppError::Validation(
                "Local path contains invalid null byte".to_string(),
            ));
        }
        Ok(PathBuf::from(trimmed))
    }

    async fn open_sftp(&self, ssh_manager: &SshManager, connection_id: &str) -> AppResult<SftpSession> {
        let channel = ssh_manager.open_channel(connection_id).await?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to start SFTP subsystem: {e}")))?;

        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to initialize SFTP session: {e}")))?;
        sftp.set_timeout(30);
        Ok(sftp)
    }

    // ---- Local Filesystem Operations ----
    pub fn get_local_home_dir() -> AppResult<String> {
        let dir = dirs::home_dir()
            .or_else(|| std::env::current_dir().ok())
            .ok_or_else(|| AppError::Io("Unable to determine local home directory".to_string()))?;
        Ok(dir.to_string_lossy().to_string())
    }

    pub fn list_local_dir(path: &str) -> AppResult<Vec<FileEntry>> {
        let dir_path = Self::validate_local_path(path)?;
        let entries = std::fs::read_dir(&dir_path)
            .map_err(|e| AppError::Io(format!("Failed to read {}: {}", dir_path.display(), e)))?;

        let mut list = Vec::new();
        for entry_res in entries {
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => continue,
            };
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            let file_type = entry.file_type().ok();
            let is_symlink = file_type.map(|ft| ft.is_symlink()).unwrap_or(false);
            let is_dir = meta.is_dir();
            let modified_at = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64);

            list.push(FileEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                path: entry.path().to_string_lossy().to_string(),
                is_dir,
                is_symlink,
                size: if is_dir { 0 } else { meta.len() },
                modified_at,
                permissions: Some(if meta.permissions().readonly() {
                    0o444
                } else if is_dir {
                    0o755
                } else {
                    0o644
                }),
                uid: None,
                gid: None,
            });
        }

        list.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(list)
    }

    pub fn create_local_dir(path: &str) -> AppResult<()> {
        let p = Self::validate_local_path(path)?;
        std::fs::create_dir_all(p)?;
        Ok(())
    }

    pub fn rename_local_item(old_path: &str, new_path: &str) -> AppResult<()> {
        let old_p = Self::validate_local_path(old_path)?;
        let new_p = Self::validate_local_path(new_path)?;
        std::fs::rename(old_p, new_p)?;
        Ok(())
    }

    pub fn delete_local_item(path: &str) -> AppResult<()> {
        let p = Self::validate_local_path(path)?;
        if p.is_dir() {
            std::fs::remove_dir_all(p)?;
        } else {
            std::fs::remove_file(p)?;
        }
        Ok(())
    }

    // ---- Remote SFTP Operations ----
    pub async fn get_remote_home_dir(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
    ) -> AppResult<String> {
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        let home = sftp
            .canonicalize(".")
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to resolve home directory: {e}")))?;
        let _ = sftp.close().await;
        Ok(home)
    }

    pub async fn list_remote_dir(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        path: &str,
    ) -> AppResult<Vec<FileEntry>> {
        let clean_path = Self::validate_remote_path(path)?;
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        let read_dir = sftp
            .read_dir(&clean_path)
            .await
            .map_err(|e| AppError::Sftp(format!("Unable to list {clean_path}: {e}")))?;

        let mut entries = Vec::new();
        for item in read_dir {
            let meta = item.metadata();
            let ft = item.file_type();
            let is_dir = ft.is_dir() || meta.is_dir();
            let is_symlink = ft.is_symlink() || meta.is_symlink();
            entries.push(FileEntry {
                name: item.file_name(),
                path: item.path(),
                is_dir,
                is_symlink,
                size: meta.size.unwrap_or(0),
                modified_at: meta.mtime.map(|m| m as i64),
                permissions: meta.permissions,
                uid: meta.uid,
                gid: meta.gid,
            });
        }
        let _ = sftp.close().await;

        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(entries)
    }

    pub async fn create_remote_dir(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        path: &str,
    ) -> AppResult<()> {
        let clean_path = Self::validate_remote_path(path)?;
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        sftp.create_dir(&clean_path)
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to create directory {clean_path}: {e}")))?;
        let _ = sftp.close().await;
        Ok(())
    }

    pub async fn rename_remote(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        old_path: &str,
        new_path: &str,
    ) -> AppResult<()> {
        let old_clean = Self::validate_remote_path(old_path)?;
        let new_clean = Self::validate_remote_path(new_path)?;
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        sftp.rename(&old_clean, &new_clean)
            .await
            .map_err(|e| AppError::Sftp(format!("Rename failed: {e}")))?;
        let _ = sftp.close().await;
        Ok(())
    }

    pub async fn copy_remote_file(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        source_path: &str,
        dest_path: &str,
    ) -> AppResult<()> {
        let src = Self::validate_remote_path(source_path)?;
        let dst = Self::validate_remote_path(dest_path)?;
        if src == dst {
            return Err(AppError::Validation(
                "Source and destination paths must be different".to_string(),
            ));
        }
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        let mut reader = sftp
            .open(&src)
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to open {src}: {e}")))?;
        let mut writer = sftp
            .create(&dst)
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to create {dst}: {e}")))?;

        let mut buf = vec![0u8; TRANSFER_CHUNK_SIZE];
        loop {
            let n = reader
                .read(&mut buf)
                .await
                .map_err(|e| AppError::Sftp(format!("Read error during copy: {e}")))?;
            if n == 0 {
                break;
            }
            writer
                .write_all(&buf[..n])
                .await
                .map_err(|e| AppError::Sftp(format!("Write error during copy: {e}")))?;
        }
        let _ = writer.shutdown().await;
        let _ = sftp.close().await;
        Ok(())
    }

    pub async fn delete_remote(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        path: &str,
        is_dir: bool,
    ) -> AppResult<()> {
        let clean = Self::validate_remote_path(path)?;
        if clean == "/" {
            return Err(AppError::Validation(
                "Refusing to delete root directory '/'".to_string(),
            ));
        }
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        if is_dir {
            Self::remove_remote_dir_recursive(&sftp, &clean).await?;
        } else {
            sftp.remove_file(&clean)
                .await
                .map_err(|e| AppError::Sftp(format!("Failed to delete file {clean}: {e}")))?;
        }
        let _ = sftp.close().await;
        Ok(())
    }

    fn remove_remote_dir_recursive<'a>(
        sftp: &'a SftpSession,
        dir_path: &'a str,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = AppResult<()>> + Send + 'a>> {
        Box::pin(async move {
            let entries = sftp
                .read_dir(dir_path)
                .await
                .map_err(|e| AppError::Sftp(format!("Failed to inspect {dir_path}: {e}")))?;
            for entry in entries {
                let sub_path = entry.path();
                if entry.file_type().is_dir() || entry.metadata().is_dir() {
                    Self::remove_remote_dir_recursive(sftp, &sub_path).await?;
                } else {
                    sftp.remove_file(&sub_path)
                        .await
                        .map_err(|e| AppError::Sftp(format!("Failed to remove {sub_path}: {e}")))?;
                }
            }
            sftp.remove_dir(dir_path)
                .await
                .map_err(|e| AppError::Sftp(format!("Failed to remove directory {dir_path}: {e}")))?;
            Ok(())
        })
    }

    pub async fn chmod_remote(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        path: &str,
        mode: u32,
    ) -> AppResult<()> {
        let clean = Self::validate_remote_path(path)?;
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        let attrs = FileAttributes {
            permissions: Some(mode & 0o7777),
            ..Default::default()
        };
        sftp.set_metadata(&clean, attrs)
            .await
            .map_err(|e| AppError::Sftp(format!("chmod failed on {clean}: {e}")))?;
        let _ = sftp.close().await;
        Ok(())
    }

    pub async fn chown_remote(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        path: &str,
        uid: u32,
        gid: u32,
    ) -> AppResult<()> {
        let clean = Self::validate_remote_path(path)?;
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        let attrs = FileAttributes {
            uid: Some(uid),
            gid: Some(gid),
            ..Default::default()
        };
        sftp.set_metadata(&clean, attrs)
            .await
            .map_err(|e| AppError::Sftp(format!("chown failed on {clean}: {e}")))?;
        let _ = sftp.close().await;
        Ok(())
    }

    pub fn cancel_transfer(&self, transfer_id: &str) -> AppResult<()> {
        if let Some(flag) = self.cancel_flags.lock().get(transfer_id) {
            flag.store(true, Ordering::SeqCst);
        }
        Ok(())
    }

    pub async fn upload_file(
        &self,
        app_handle: AppHandle,
        ssh_manager: &SshManager,
        transfer_id: String,
        connection_id: &str,
        local_path: &str,
        remote_path: &str,
    ) -> AppResult<()> {
        let local_pb = Self::validate_local_path(local_path)?;
        let remote_clean = Self::validate_remote_path(remote_path)?;
        let file_name = local_pb
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| remote_clean.clone());

        let meta = tokio::fs::metadata(&local_pb).await?;
        let total_bytes = meta.len();

        let cancel_flag = Arc::new(AtomicBool::new(false));
        self.cancel_flags
            .lock()
            .insert(transfer_id.clone(), cancel_flag.clone());

        let emit_progress = |bytes: u64, status: &str, err: Option<String>| {
            let _ = app_handle.emit(
                "sftp://transfer-progress",
                TransferProgressEvent {
                    transfer_id: transfer_id.clone(),
                    connection_id: connection_id.to_string(),
                    direction: "upload".to_string(),
                    file_name: file_name.clone(),
                    source_path: local_pb.to_string_lossy().to_string(),
                    destination_path: remote_clean.clone(),
                    bytes_transferred: bytes,
                    total_bytes,
                    status: status.to_string(),
                    error: err,
                },
            );
        };

        emit_progress(0, "transferring", None);

        let result: AppResult<()> = async {
            let mut local_file = tokio::fs::File::open(&local_pb).await?;
            let sftp = self.open_sftp(ssh_manager, connection_id).await?;
            let mut remote_file = sftp
                .create(&remote_clean)
                .await
                .map_err(|e| AppError::Sftp(format!("Cannot create {remote_clean}: {e}")))?;

            let mut buf = vec![0u8; TRANSFER_CHUNK_SIZE];
            let mut transferred = 0u64;
            let mut last_emit = Instant::now();

            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    let _ = remote_file.shutdown().await;
                    let _ = sftp.remove_file(&remote_clean).await;
                    let _ = sftp.close().await;
                    return Err(AppError::Sftp("Transfer cancelled by user".to_string()));
                }

                let n = local_file.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                remote_file
                    .write_all(&buf[..n])
                    .await
                    .map_err(|e| AppError::Sftp(format!("Upload write failed: {e}")))?;
                transferred += n as u64;

                if last_emit.elapsed().as_millis() >= 80 {
                    emit_progress(transferred, "transferring", None);
                    last_emit = Instant::now();
                }
            }

            let _ = remote_file.shutdown().await;
            let _ = sftp.close().await;
            emit_progress(transferred, "completed", None);
            Ok(())
        }
        .await;

        self.cancel_flags.lock().remove(&transfer_id);

        if let Err(ref e) = result {
            let status = if cancel_flag.load(Ordering::SeqCst) {
                "cancelled"
            } else {
                "error"
            };
            emit_progress(0, status, Some(e.to_string()));
        }

        result
    }

    pub async fn download_file(
        &self,
        app_handle: AppHandle,
        ssh_manager: &SshManager,
        transfer_id: String,
        connection_id: &str,
        remote_path: &str,
        local_path: &str,
    ) -> AppResult<()> {
        let remote_clean = Self::validate_remote_path(remote_path)?;
        let local_pb = Self::validate_local_path(local_path)?;
        let file_name = Path::new(&remote_clean)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| remote_clean.clone());

        let cancel_flag = Arc::new(AtomicBool::new(false));
        self.cancel_flags
            .lock()
            .insert(transfer_id.clone(), cancel_flag.clone());

        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        let meta = sftp
            .metadata(&remote_clean)
            .await
            .map_err(|e| AppError::Sftp(format!("Cannot stat {remote_clean}: {e}")))?;
        let total_bytes = meta.size.unwrap_or(0);

        let emit_progress = |bytes: u64, status: &str, err: Option<String>| {
            let _ = app_handle.emit(
                "sftp://transfer-progress",
                TransferProgressEvent {
                    transfer_id: transfer_id.clone(),
                    connection_id: connection_id.to_string(),
                    direction: "download".to_string(),
                    file_name: file_name.clone(),
                    source_path: remote_clean.clone(),
                    destination_path: local_pb.to_string_lossy().to_string(),
                    bytes_transferred: bytes,
                    total_bytes,
                    status: status.to_string(),
                    error: err,
                },
            );
        };

        emit_progress(0, "transferring", None);

        let result: AppResult<()> = async {
            if let Some(parent) = local_pb.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            let mut remote_file = sftp
                .open(&remote_clean)
                .await
                .map_err(|e| AppError::Sftp(format!("Cannot open {remote_clean}: {e}")))?;
            let mut local_file = tokio::fs::File::create(&local_pb).await?;

            let mut buf = vec![0u8; TRANSFER_CHUNK_SIZE];
            let mut transferred = 0u64;
            let mut last_emit = Instant::now();

            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    drop(local_file);
                    let _ = tokio::fs::remove_file(&local_pb).await;
                    let _ = sftp.close().await;
                    return Err(AppError::Sftp("Transfer cancelled by user".to_string()));
                }

                let n = remote_file
                    .read(&mut buf)
                    .await
                    .map_err(|e| AppError::Sftp(format!("Download read failed: {e}")))?;
                if n == 0 {
                    break;
                }
                local_file.write_all(&buf[..n]).await?;
                transferred += n as u64;

                if last_emit.elapsed().as_millis() >= 80 {
                    emit_progress(transferred, "transferring", None);
                    last_emit = Instant::now();
                }
            }

            local_file.flush().await?;
            let _ = sftp.close().await;
            emit_progress(transferred, "completed", None);
            Ok(())
        }
        .await;

        self.cancel_flags.lock().remove(&transfer_id);

        if let Err(ref e) = result {
            let status = if cancel_flag.load(Ordering::SeqCst) {
                "cancelled"
            } else {
                "error"
            };
            emit_progress(0, status, Some(e.to_string()));
        }

        result
    }

    // ---- Built-in Remote Text Editor Operations ----
    pub async fn read_remote_text_file(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        remote_path: &str,
    ) -> AppResult<RemoteFileContent> {
        let clean = Self::validate_remote_path(remote_path)?;
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;
        let meta = sftp
            .metadata(&clean)
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to stat {clean}: {e}")))?;

        let size = meta.size.unwrap_or(0);
        if size > MAX_EDITOR_FILE_BYTES {
            let _ = sftp.close().await;
            return Err(AppError::Validation(format!(
                "File is too large for direct text editing ({} bytes, limit 10 MB)",
                size
            )));
        }

        let raw_bytes = sftp
            .read(&clean)
            .await
            .map_err(|e| AppError::Sftp(format!("Failed to read {clean}: {e}")))?;
        let _ = sftp.close().await;

        // Detect binary null bytes in first 8 KiB
        let sample_len = raw_bytes.len().min(8192);
        if raw_bytes[..sample_len].contains(&0) {
            return Err(AppError::Validation(
                "File appears to be a binary file and cannot be opened in the text editor"
                    .to_string(),
            ));
        }

        let content = String::from_utf8(raw_bytes).map_err(|_| {
            AppError::Validation("File is not valid UTF-8 text".to_string())
        })?;

        let line_ending = if content.contains("\r\n") {
            "crlf".to_string()
        } else {
            "lf".to_string()
        };

        Ok(RemoteFileContent {
            path: clean,
            content,
            encoding: "utf-8".to_string(),
            line_ending,
            modified_at: meta.mtime.map(|m| m as i64),
            permissions: meta.permissions,
            size,
        })
    }

    pub async fn save_remote_text_file(
        &self,
        ssh_manager: &SshManager,
        connection_id: &str,
        remote_path: &str,
        content: &str,
        create_backup: bool,
        expected_modified_at: Option<i64>,
        force_overwrite: bool,
    ) -> AppResult<SaveRemoteFileResult> {
        let clean = Self::validate_remote_path(remote_path)?;
        let sftp = self.open_sftp(ssh_manager, connection_id).await?;

        let existing_meta = sftp.metadata(&clean).await.ok();

        // Check concurrent modification when expected_modified_at is provided
        if !force_overwrite {
            if let (Some(expected_mtime), Some(ref current_meta)) =
                (expected_modified_at, &existing_meta)
            {
                if let Some(actual_mtime) = current_meta.mtime {
                    if (actual_mtime as i64) != expected_mtime {
                        let _ = sftp.close().await;
                        return Err(AppError::ConcurrentModification(format!(
                            "Remote file '{clean}' was modified on the server since it was opened (expected mtime {expected_mtime}, found {actual_mtime})."
                        )));
                    }
                }
            }
        }

        // Create a temporary backup before overwriting existing remote files
        let mut backup_created: Option<String> = None;
        if create_backup && existing_meta.is_some() {
            let bak_path = format!("{clean}.mrixterm.bak");
            if let Ok(existing_bytes) = sftp.read(&clean).await {
                if let Ok(mut bak_file) = sftp.create(&bak_path).await {
                    if bak_file.write_all(&existing_bytes).await.is_ok() {
                        let _ = bak_file.shutdown().await;
                        backup_created = Some(bak_path);
                    }
                }
            }
        }

        let bytes = content.as_bytes();
        let mut out_file = sftp.create(&clean).await.map_err(|e| {
            AppError::Sftp(format!(
                "Failed to open '{clean}' for writing (check permissions): {e}"
            ))
        })?;
        out_file
            .write_all(bytes)
            .await
            .map_err(|e| AppError::Sftp(format!("Failed writing '{clean}': {e}")))?;
        let _ = out_file.shutdown().await;

        // Preserve original permissions when present
        if let Some(perms) = existing_meta.and_then(|m| m.permissions) {
            let _ = sftp
                .set_metadata(
                    &clean,
                    FileAttributes {
                        permissions: Some(perms & 0o7777),
                        ..Default::default()
                    },
                )
                .await;
        }

        let updated_meta = sftp.metadata(&clean).await.ok();
        let _ = sftp.close().await;

        Ok(SaveRemoteFileResult {
            path: clean,
            modified_at: updated_meta.and_then(|m| m.mtime.map(|v| v as i64)),
            backup_path: backup_created,
            size: bytes.len() as u64,
        })
    }
}
