use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{TunnelRuntimeStatus, TunnelType};
use crate::ssh::{RemoteForwardTarget, SshManager};
use std::collections::HashMap;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, RwLock};

struct ActiveTunnelEntry {
    pub connection_id: String,
    pub status: String,
    pub active_connections: Arc<AtomicUsize>,
    pub bytes_transferred: Arc<AtomicU64>,
    pub stop_tx: watch::Sender<bool>,
}

#[derive(Clone)]
pub struct TunnelManager {
    active: Arc<RwLock<HashMap<String, ActiveTunnelEntry>>>,
    db: Database,
}

impl TunnelManager {
    pub fn new(db: Database) -> Self {
        Self {
            active: Arc::new(RwLock::new(HashMap::new())),
            db,
        }
    }

    pub async fn list_statuses(&self) -> AppResult<Vec<TunnelRuntimeStatus>> {
        let all_configs = self.db.list_tunnels()?;
        let active_map = self.active.read().await;
        let mut out = Vec::with_capacity(all_configs.len());

        for cfg in all_configs {
            if let Some(rt) = active_map.get(&cfg.id) {
                out.push(TunnelRuntimeStatus {
                    tunnel_id: cfg.id,
                    connection_id: Some(rt.connection_id.clone()),
                    status: rt.status.clone(),
                    active_connections: rt.active_connections.load(Ordering::Relaxed),
                    bytes_transferred: rt.bytes_transferred.load(Ordering::Relaxed),
                    error_message: None,
                });
            } else {
                out.push(TunnelRuntimeStatus {
                    tunnel_id: cfg.id,
                    connection_id: None,
                    status: "stopped".to_string(),
                    active_connections: 0,
                    bytes_transferred: 0,
                    error_message: None,
                });
            }
        }

        Ok(out)
    }

    pub async fn start_auto_tunnels_for_profile(
        &self,
        app_handle: &AppHandle,
        ssh_manager: &SshManager,
        profile_id: &str,
        connection_id: &str,
    ) {
        if let Ok(tunnels) = self.db.list_tunnels_for_profile(profile_id) {
            for t in tunnels {
                if t.auto_start {
                    let already_running = self.active.read().await.contains_key(&t.id);
                    if !already_running {
                        let _ = self
                            .start_tunnel(
                                app_handle.clone(),
                                ssh_manager.clone(),
                                &t.id,
                                Some(connection_id.to_string()),
                            )
                            .await;
                    }
                }
            }
        }
    }

    pub async fn start_tunnel(
        &self,
        app_handle: AppHandle,
        ssh_manager: SshManager,
        tunnel_id: &str,
        connection_id_opt: Option<String>,
    ) -> AppResult<TunnelRuntimeStatus> {
        // Stop existing runtime if already active
        let _ = self.stop_tunnel(&app_handle, &ssh_manager, tunnel_id).await;

        let config = self
            .db
            .get_tunnel(tunnel_id)?
            .ok_or_else(|| AppError::NotFound(format!("Tunnel {tunnel_id} not found")))?;

        // Resolve or establish SSH connection for this tunnel's server profile
        let connection_id = match connection_id_opt {
            Some(cid) => cid,
            None => {
                if let Some(existing) = ssh_manager.find_session_by_profile(&config.profile_id).await
                {
                    existing.connection_id.clone()
                } else {
                    let info = ssh_manager
                        .connect_profile(app_handle.clone(), &config.profile_id, None, None)
                        .await?;
                    info.connection_id
                }
            }
        };

        let session = ssh_manager.get_session(&connection_id).await?;
        let active_conns = Arc::new(AtomicUsize::new(0));
        let bytes_counter = Arc::new(AtomicU64::new(0));
        let (stop_tx, stop_rx) = watch::channel(false);

        match config.tunnel_type {
            TunnelType::Local => {
                let dest_host = config.destination_host.clone().ok_or_else(|| {
                    AppError::Validation(
                        "Destination hostname is required for Local Port Forwarding (-L)"
                            .to_string(),
                    )
                })?;
                let dest_port = config.destination_port.ok_or_else(|| {
                    AppError::Validation(
                        "Destination port is required for Local Port Forwarding (-L)".to_string(),
                    )
                })?;

                let bind_addr = format!("{}:{}", config.local_bind_address, config.local_port);
                let listener = TcpListener::bind(&bind_addr).await.map_err(|e| {
                    AppError::Tunnel(format!(
                        "Port conflict or bind failure on {bind_addr}: {e}"
                    ))
                })?;

                session.active_tunnels.fetch_add(1, Ordering::Relaxed);
                let conns_clone = active_conns.clone();
                let bytes_clone = bytes_counter.clone();
                let ssh_clone = ssh_manager.clone();
                let cid_clone = connection_id.clone();
                let tid_clone = config.id.clone();
                let active_map = self.active.clone();
                let app_clone = app_handle.clone();
                let session_clone = session.clone();

                tokio::spawn(async move {
                    let mut stop_rx = stop_rx;
                    let stop_rx_template = stop_rx.clone();
                    loop {
                        tokio::select! {
                            _ = async { let _ = stop_rx.wait_for(|&stopped| stopped).await; } => {
                                break;
                            }
                            accept_res = listener.accept() => {
                                match accept_res {
                                    Ok((mut tcp_stream, peer_addr)) => {
                                        let ssh_inner = ssh_clone.clone();
                                        let cid_inner = cid_clone.clone();
                                        let d_host = dest_host.clone();
                                        let c_count = conns_clone.clone();
                                        let b_count = bytes_clone.clone();
                                        let mut conn_stop_rx = stop_rx_template.clone();

                                        tokio::spawn(async move {
                                            if *conn_stop_rx.borrow() {
                                                return;
                                            }
                                            c_count.fetch_add(1, Ordering::Relaxed);
                                            if let Ok(channel) = ssh_inner
                                                .open_direct_tcpip(
                                                    &cid_inner,
                                                    &d_host,
                                                    dest_port,
                                                    &peer_addr.ip().to_string(),
                                                    peer_addr.port(),
                                                )
                                                .await
                                            {
                                                let mut chan_stream = channel.into_stream();
                                                let mut stopped_flag = false;
                                                tokio::select! {
                                                    _ = async { let _ = conn_stop_rx.wait_for(|&stopped| stopped).await; } => {
                                                        stopped_flag = true;
                                                    }
                                                    res = tokio::io::copy_bidirectional(
                                                        &mut tcp_stream,
                                                        &mut chan_stream,
                                                    ) => {
                                                        if let Ok((a, b)) = res {
                                                            b_count.fetch_add(a + b, Ordering::Relaxed);
                                                        }
                                                    }
                                                }
                                                if stopped_flag {
                                                    let _ = tcp_stream.shutdown().await;
                                                }
                                            }
                                            c_count.fetch_sub(1, Ordering::Relaxed);
                                        });
                                    }
                                    Err(_) => break,
                                }
                            }
                        }
                    }
                    drop(listener);

                    session_clone.active_tunnels.fetch_sub(1, Ordering::Relaxed);
                    active_map.write().await.remove(&tid_clone);
                    let _ = app_clone.emit(
                        "tunnel://status",
                        TunnelRuntimeStatus {
                            tunnel_id: tid_clone,
                            connection_id: None,
                            status: "stopped".to_string(),
                            active_connections: 0,
                            bytes_transferred: bytes_clone.load(Ordering::Relaxed),
                            error_message: None,
                        },
                    );
                });
            }

            TunnelType::Dynamic => {
                let bind_addr = format!("{}:{}", config.local_bind_address, config.local_port);
                let listener = TcpListener::bind(&bind_addr).await.map_err(|e| {
                    AppError::Tunnel(format!(
                        "Port conflict or bind failure on SOCKS5 {bind_addr}: {e}"
                    ))
                })?;

                session.active_tunnels.fetch_add(1, Ordering::Relaxed);
                let conns_clone = active_conns.clone();
                let bytes_clone = bytes_counter.clone();
                let ssh_clone = ssh_manager.clone();
                let cid_clone = connection_id.clone();
                let tid_clone = config.id.clone();
                let active_map = self.active.clone();
                let app_clone = app_handle.clone();
                let session_clone = session.clone();

                tokio::spawn(async move {
                    let mut stop_rx = stop_rx;
                    let stop_rx_template = stop_rx.clone();
                    loop {
                        tokio::select! {
                            _ = async { let _ = stop_rx.wait_for(|&stopped| stopped).await; } => break,
                            accept_res = listener.accept() => {
                                match accept_res {
                                    Ok((tcp_stream, peer_addr)) => {
                                        let ssh_inner = ssh_clone.clone();
                                        let cid_inner = cid_clone.clone();
                                        let c_count = conns_clone.clone();
                                        let b_count = bytes_clone.clone();
                                        let conn_stop_rx = stop_rx_template.clone();

                                        tokio::spawn(async move {
                                            if *conn_stop_rx.borrow() {
                                                return;
                                            }
                                            c_count.fetch_add(1, Ordering::Relaxed);
                                            let _ = handle_socks5_connection(
                                                tcp_stream,
                                                peer_addr.ip().to_string(),
                                                peer_addr.port(),
                                                ssh_inner,
                                                cid_inner,
                                                b_count,
                                                conn_stop_rx,
                                            )
                                            .await;
                                            c_count.fetch_sub(1, Ordering::Relaxed);
                                        });
                                    }
                                    Err(_) => break,
                                }
                            }
                        }
                    }
                    drop(listener);

                    session_clone.active_tunnels.fetch_sub(1, Ordering::Relaxed);
                    active_map.write().await.remove(&tid_clone);
                    let _ = app_clone.emit(
                        "tunnel://status",
                        TunnelRuntimeStatus {
                            tunnel_id: tid_clone,
                            connection_id: None,
                            status: "stopped".to_string(),
                            active_connections: 0,
                            bytes_transferred: bytes_clone.load(Ordering::Relaxed),
                            error_message: None,
                        },
                    );
                });
            }

            TunnelType::Remote => {
                let dest_host = config
                    .destination_host
                    .clone()
                    .unwrap_or_else(|| "127.0.0.1".to_string());
                let dest_port = config.destination_port.ok_or_else(|| {
                    AppError::Validation(
                        "Local destination port is required for Remote Port Forwarding (-R)"
                            .to_string(),
                    )
                })?;
                let remote_bind = config
                    .remote_bind_address
                    .clone()
                    .unwrap_or_else(|| "127.0.0.1".to_string());
                let remote_port = config.local_port;

                {
                    let mut guard = session.handle.lock().await;
                    guard
                        .tcpip_forward(&remote_bind, remote_port as u32)
                        .await
                        .map_err(|e| {
                            AppError::Tunnel(format!(
                                "Remote port forward rejected on {remote_bind}:{remote_port}: {e}"
                            ))
                        })?;
                }

                session.remote_forwards.write().await.insert(
                    remote_port,
                    RemoteForwardTarget {
                        destination_host: dest_host,
                        destination_port: dest_port,
                        active_connections: active_conns.clone(),
                        bytes_transferred: bytes_counter.clone(),
                        stop_rx: stop_rx.clone(),
                    },
                );
                session.active_tunnels.fetch_add(1, Ordering::Relaxed);

                let session_clone = session.clone();
                let tid_clone = config.id.clone();
                let active_map = self.active.clone();
                let app_clone = app_handle.clone();
                let bytes_clone = bytes_counter.clone();

                tokio::spawn(async move {
                    let mut stop_rx = stop_rx;
                    let _ = stop_rx.wait_for(|&stopped| stopped).await;
                    session_clone
                        .remote_forwards
                        .write()
                        .await
                        .remove(&remote_port);
                    {
                        let guard = session_clone.handle.lock().await;
                        let _ = guard
                            .cancel_tcpip_forward(&remote_bind, remote_port as u32)
                            .await;
                    }
                    session_clone.active_tunnels.fetch_sub(1, Ordering::Relaxed);
                    active_map.write().await.remove(&tid_clone);
                    let _ = app_clone.emit(
                        "tunnel://status",
                        TunnelRuntimeStatus {
                            tunnel_id: tid_clone,
                            connection_id: None,
                            status: "stopped".to_string(),
                            active_connections: 0,
                            bytes_transferred: bytes_clone.load(Ordering::Relaxed),
                            error_message: None,
                        },
                    );
                });
            }
        }

        let status = TunnelRuntimeStatus {
            tunnel_id: config.id.clone(),
            connection_id: Some(connection_id.clone()),
            status: "active".to_string(),
            active_connections: 0,
            bytes_transferred: 0,
            error_message: None,
        };

        self.active.write().await.insert(
            config.id.clone(),
            ActiveTunnelEntry {
                connection_id,
                status: "active".to_string(),
                active_connections: active_conns,
                bytes_transferred: bytes_counter,
                stop_tx,
            },
        );

        let _ = app_handle.emit("tunnel://status", status.clone());
        Ok(status)
    }

    pub async fn stop_tunnel(
        &self,
        app_handle: &AppHandle,
        _ssh_manager: &SshManager,
        tunnel_id: &str,
    ) -> AppResult<()> {
        if let Some(entry) = self.active.write().await.remove(tunnel_id) {
            let _ = entry.stop_tx.send(true);
            let _ = app_handle.emit(
                "tunnel://status",
                TunnelRuntimeStatus {
                    tunnel_id: tunnel_id.to_string(),
                    connection_id: None,
                    status: "stopped".to_string(),
                    active_connections: 0,
                    bytes_transferred: entry.bytes_transferred.load(Ordering::Relaxed),
                    error_message: None,
                },
            );
        }
        Ok(())
    }

    pub async fn stop_all_for_connection(&self, app_handle: &AppHandle, connection_id: &str) {
        let mut to_stop = Vec::new();
        {
            let map = self.active.read().await;
            for (tid, entry) in map.iter() {
                if entry.connection_id == connection_id {
                    to_stop.push(tid.clone());
                }
            }
        }
        for tid in to_stop {
            if let Some(entry) = self.active.write().await.remove(&tid) {
                let _ = entry.stop_tx.send(true);
                let _ = app_handle.emit(
                    "tunnel://status",
                    TunnelRuntimeStatus {
                        tunnel_id: tid,
                        connection_id: None,
                        status: "stopped".to_string(),
                        active_connections: 0,
                        bytes_transferred: 0,
                        error_message: Some("SSH session disconnected".to_string()),
                    },
                );
            }
        }
    }
}

/// Pure-Rust RFC 1928 SOCKS5 CONNECT handler for Dynamic Port Forwarding (-D)
async fn handle_socks5_connection(
    mut stream: TcpStream,
    peer_ip: String,
    peer_port: u16,
    ssh_manager: SshManager,
    connection_id: String,
    bytes_counter: Arc<AtomicU64>,
    mut stop_rx: watch::Receiver<bool>,
) -> AppResult<()> {
    let mut header = [0u8; 2];
    stream.read_exact(&mut header).await?;
    if header[0] != 0x05 {
        return Err(AppError::Tunnel("Unsupported SOCKS version".to_string()));
    }
    let nmethods = header[1] as usize;
    let mut methods = vec![0u8; nmethods];
    stream.read_exact(&mut methods).await?;

    // Reply: SOCKS5 No-Authentication (0x00)
    stream.write_all(&[0x05, 0x00]).await?;

    // Read CONNECT request header: VER, CMD, RSV, ATYP
    let mut req = [0u8; 4];
    stream.read_exact(&mut req).await?;
    if req[0] != 0x05 || req[1] != 0x01 {
        // Command not supported (only TCP CONNECT 0x01)
        let _ = stream
            .write_all(&[0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
            .await;
        return Err(AppError::Tunnel("Only SOCKS5 CONNECT is supported".to_string()));
    }

    let dest_host = match req[3] {
        0x01 => {
            let mut ipv4 = [0u8; 4];
            stream.read_exact(&mut ipv4).await?;
            Ipv4Addr::from(ipv4).to_string()
        }
        0x03 => {
            let mut len_buf = [0u8; 1];
            stream.read_exact(&mut len_buf).await?;
            let domain_len = len_buf[0] as usize;
            let mut domain = vec![0u8; domain_len];
            stream.read_exact(&mut domain).await?;
            String::from_utf8_lossy(&domain).to_string()
        }
        0x04 => {
            let mut ipv6 = [0u8; 16];
            stream.read_exact(&mut ipv6).await?;
            Ipv6Addr::from(ipv6).to_string()
        }
        _ => {
            let _ = stream
                .write_all(&[0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await;
            return Err(AppError::Tunnel(
                "Unsupported SOCKS5 address type".to_string(),
            ));
        }
    };

    let mut port_buf = [0u8; 2];
    stream.read_exact(&mut port_buf).await?;
    let dest_port = u16::from_be_bytes(port_buf);

    match ssh_manager
        .open_direct_tcpip(&connection_id, &dest_host, dest_port, &peer_ip, peer_port)
        .await
    {
        Ok(channel) => {
            // SOCKS5 succeeded reply
            stream
                .write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await?;
            let mut chan_stream = channel.into_stream();
            let mut stopped_flag = false;
            tokio::select! {
                _ = async { let _ = stop_rx.wait_for(|&stopped| stopped).await; } => {
                    stopped_flag = true;
                }
                res = tokio::io::copy_bidirectional(&mut stream, &mut chan_stream) => {
                    if let Ok((a, b)) = res {
                        bytes_counter.fetch_add(a + b, Ordering::Relaxed);
                    }
                }
            }
            if stopped_flag {
                let _ = stream.shutdown().await;
            }
            Ok(())
        }
        Err(e) => {
            // Host unreachable / connection refused reply
            let _ = stream
                .write_all(&[0x05, 0x04, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await;
            Err(e)
        }
    }
}
