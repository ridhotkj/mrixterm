use crate::error::{AppError, AppResult};
use crate::models::{PtyExitPayload, PtyOutputPayload};
use crate::ssh::SshManager;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use russh::ChannelMsg;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, RwLock};
use uuid::Uuid;

pub enum PtyCommand {
    Write(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

struct PtyHandle {
    pub connection_id: String,
    pub tx: mpsc::UnboundedSender<PtyCommand>,
}

#[derive(Clone)]
pub struct PtyManager {
    ptys: Arc<RwLock<HashMap<String, PtyHandle>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            ptys: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn open_pty(
        &self,
        app_handle: AppHandle,
        ssh_manager: &SshManager,
        connection_id: &str,
        cols: u32,
        rows: u32,
    ) -> AppResult<String> {
        let session = ssh_manager.get_session(connection_id).await?;
        let mut channel = ssh_manager.open_channel(connection_id).await?;

        channel
            .request_pty(
                true,
                "xterm-256color",
                cols.max(10),
                rows.max(4),
                0,
                0,
                &[],
            )
            .await
            .map_err(|e| AppError::Ssh(format!("PTY allocation failed: {e}")))?;

        channel
            .request_shell(true)
            .await
            .map_err(|e| AppError::Ssh(format!("Shell request failed: {e}")))?;

        let pty_id = Uuid::new_v4().to_string();
        let (tx, mut rx) = mpsc::unbounded_channel::<PtyCommand>();

        session.active_ptys.fetch_add(1, Ordering::Relaxed);
        self.ptys.write().await.insert(
            pty_id.clone(),
            PtyHandle {
                connection_id: connection_id.to_string(),
                tx,
            },
        );

        let ptys_map = self.ptys.clone();
        let pty_id_clone = pty_id.clone();
        let conn_id_clone = connection_id.to_string();

        tokio::spawn(async move {
            let mut exit_reason = "Remote shell closed".to_string();

            loop {
                tokio::select! {
                    maybe_cmd = rx.recv() => {
                        match maybe_cmd {
                            Some(PtyCommand::Write(bytes)) => {
                                if channel.data(&bytes[..]).await.is_err() {
                                    exit_reason = "Failed to send data to SSH channel".to_string();
                                    break;
                                }
                            }
                            Some(PtyCommand::Resize { cols, rows }) => {
                                let _ = channel.window_change(cols.max(10), rows.max(4), 0, 0).await;
                            }
                            Some(PtyCommand::Close) | None => {
                                exit_reason = "Closed by user".to_string();
                                let _ = channel.eof().await;
                                let _ = channel.close().await;
                                break;
                            }
                        }
                    }
                    maybe_msg = channel.wait() => {
                        match maybe_msg {
                            Some(ChannelMsg::Data { data }) => {
                                let encoded = BASE64_STANDARD.encode(&data[..]);
                                let _ = app_handle.emit(
                                    "pty://output",
                                    PtyOutputPayload {
                                        pty_id: pty_id_clone.clone(),
                                        connection_id: conn_id_clone.clone(),
                                        data_base64: encoded,
                                    },
                                );
                            }
                            Some(ChannelMsg::ExtendedData { data, .. }) => {
                                let encoded = BASE64_STANDARD.encode(&data[..]);
                                let _ = app_handle.emit(
                                    "pty://output",
                                    PtyOutputPayload {
                                        pty_id: pty_id_clone.clone(),
                                        connection_id: conn_id_clone.clone(),
                                        data_base64: encoded,
                                    },
                                );
                            }
                            Some(ChannelMsg::ExitStatus { exit_status }) => {
                                exit_reason = format!("Shell exited with status {exit_status}");
                            }
                            Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                                break;
                            }
                            _ => {}
                        }
                    }
                }
            }

            session.active_ptys.fetch_sub(1, Ordering::Relaxed);
            ptys_map.write().await.remove(&pty_id_clone);

            let _ = app_handle.emit(
                "pty://exit",
                PtyExitPayload {
                    pty_id: pty_id_clone,
                    connection_id: conn_id_clone,
                    reason: exit_reason,
                },
            );
        });

        Ok(pty_id)
    }

    pub async fn write_pty(&self, pty_id: &str, data: Vec<u8>) -> AppResult<()> {
        let map = self.ptys.read().await;
        let handle = map
            .get(pty_id)
            .ok_or_else(|| AppError::NotFound(format!("PTY {pty_id} not found")))?;
        handle
            .tx
            .send(PtyCommand::Write(data))
            .map_err(|_| AppError::Ssh("PTY write channel closed".to_string()))
    }

    pub async fn resize_pty(&self, pty_id: &str, cols: u32, rows: u32) -> AppResult<()> {
        let map = self.ptys.read().await;
        if let Some(handle) = map.get(pty_id) {
            let _ = handle.tx.send(PtyCommand::Resize { cols, rows });
        }
        Ok(())
    }

    pub async fn close_pty(&self, pty_id: &str) -> AppResult<()> {
        if let Some(handle) = self.ptys.write().await.remove(pty_id) {
            let _ = handle.tx.send(PtyCommand::Close);
        }
        Ok(())
    }

    pub async fn close_all_for_connection(&self, connection_id: &str) {
        let mut to_close = Vec::new();
        {
            let map = self.ptys.read().await;
            for (id, h) in map.iter() {
                if h.connection_id == connection_id {
                    to_close.push(id.clone());
                }
            }
        }
        for id in to_close {
            let _ = self.close_pty(&id).await;
        }
    }
}
