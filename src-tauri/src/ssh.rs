use crate::credentials;
use crate::db::{Database, HostKeyCheckOutcome};
use crate::error::{AppError, AppResult};
use crate::models::{ActiveSessionInfo, AuthMethod, HostKeyPromptPayload, ServerProfile};
use async_trait::async_trait;
use base64::engine::general_purpose::{STANDARD as BASE64_STANDARD, STANDARD_NO_PAD};
use base64::Engine;
use chrono::Utc;
use parking_lot::Mutex;
use russh::client::{self, Handle, KeyboardInteractiveAuthResponse, Msg};
use russh::Channel;
use russh_keys::agent::client::AgentClient;
use russh_keys::key::{KeyPair, PublicKey, SignatureHash};
use russh_keys::PublicKeyBase64;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use tokio::sync::{oneshot, watch, RwLock};
use uuid::Uuid;

#[derive(Clone)]
pub struct RemoteForwardTarget {
    pub destination_host: String,
    pub destination_port: u16,
    pub active_connections: Arc<AtomicUsize>,
    pub bytes_transferred: Arc<AtomicU64>,
    pub stop_rx: watch::Receiver<bool>,
}

pub struct SshClientHandler {
    pub connection_id: String,
    pub hostname: String,
    pub port: u16,
    pub db: Database,
    pub app_handle: AppHandle,
    pub pending_host_keys: Arc<Mutex<HashMap<String, oneshot::Sender<bool>>>>,
    pub remote_forwards: Arc<RwLock<HashMap<u16, RemoteForwardTarget>>>,
    pub sessions_map: Arc<RwLock<HashMap<String, Arc<SshSessionEntry>>>>,
}

#[async_trait]
impl client::Handler for SshClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        let key_bytes = server_public_key.public_key_bytes();
        let key_b64 = BASE64_STANDARD.encode(&key_bytes);
        let digest = Sha256::digest(&key_bytes);
        let fingerprint = format!("SHA256:{}", STANDARD_NO_PAD.encode(digest));
        let key_type = server_public_key.name().to_string();

        let check = self
            .db
            .check_known_host(&self.hostname, self.port, &key_b64)
            .unwrap_or(HostKeyCheckOutcome::Unknown);

        match check {
            HostKeyCheckOutcome::Matched => Ok(true),
            HostKeyCheckOutcome::Unknown => {
                self.prompt_user_for_host_key(
                    key_type,
                    fingerprint,
                    key_b64,
                    "unknown",
                    None,
                )
                .await
            }
            HostKeyCheckOutcome::Changed {
                previous_fingerprint,
            } => {
                self.prompt_user_for_host_key(
                    key_type,
                    fingerprint,
                    key_b64,
                    "changed",
                    Some(previous_fingerprint),
                )
                .await
            }
        }
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let target_opt = {
            let map = self.remote_forwards.read().await;
            map.get(&(connected_port as u16)).cloned()
        };

        if let Some(target) = target_opt {
            tokio::spawn(async move {
                if *target.stop_rx.borrow() {
                    return;
                }
                let mut stop_rx = target.stop_rx.clone();
                target.active_connections.fetch_add(1, Ordering::Relaxed);
                let addr = format!("{}:{}", target.destination_host, target.destination_port);
                if let Ok(mut tcp_stream) = TcpStream::connect(&addr).await {
                    let mut chan_stream = channel.into_stream();
                    let mut stopped_flag = false;
                    tokio::select! {
                        _ = async { let _ = stop_rx.wait_for(|&stopped| stopped).await; } => {
                            stopped_flag = true;
                        }
                        res = tokio::io::copy_bidirectional(&mut chan_stream, &mut tcp_stream) => {
                            if let Ok((a, b)) = res {
                                target
                                    .bytes_transferred
                                    .fetch_add(a + b, Ordering::Relaxed);
                            }
                        }
                    }
                    if stopped_flag {
                        let _ = tcp_stream.shutdown().await;
                    }
                }
                target.active_connections.fetch_sub(1, Ordering::Relaxed);
            });
        }

        Ok(())
    }
}

impl SshClientHandler {
    async fn prompt_user_for_host_key(
        &self,
        key_type: String,
        fingerprint: String,
        key_b64: String,
        status: &str,
        previous_fingerprint: Option<String>,
    ) -> Result<bool, russh::Error> {
        let request_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel::<bool>();
        {
            self.pending_host_keys.lock().insert(request_id.clone(), tx);
        }

        let payload = HostKeyPromptPayload {
            request_id: request_id.clone(),
            hostname: self.hostname.clone(),
            port: self.port,
            key_type: key_type.clone(),
            fingerprint: fingerprint.clone(),
            status: status.to_string(),
            previous_fingerprint,
        };

        let _ = self.app_handle.emit("ssh://host-key-prompt", payload);

        let accepted = match tokio::time::timeout(Duration::from_secs(90), rx).await {
            Ok(Ok(choice)) => choice,
            _ => {
                self.pending_host_keys.lock().remove(&request_id);
                false
            }
        };

        if accepted {
            let _ = self.db.save_known_host(
                &self.hostname,
                self.port,
                &key_type,
                &fingerprint,
                &key_b64,
            );
            Ok(true)
        } else {
            Ok(false)
        }
    }
}

pub struct SshSessionEntry {
    pub connection_id: String,
    pub profile: ServerProfile,
    pub connected_at: String,
    pub handle: tokio::sync::Mutex<Handle<SshClientHandler>>,
    pub remote_forwards: Arc<RwLock<HashMap<u16, RemoteForwardTarget>>>,
    pub active_ptys: AtomicUsize,
    pub active_tunnels: AtomicUsize,
}

#[derive(Clone)]
pub struct SshManager {
    sessions: Arc<RwLock<HashMap<String, Arc<SshSessionEntry>>>>,
    pending_host_keys: Arc<Mutex<HashMap<String, oneshot::Sender<bool>>>>,
    db: Database,
}

impl SshManager {
    pub fn new(db: Database) -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
            pending_host_keys: Arc::new(Mutex::new(HashMap::new())),
            db,
        }
    }

    pub fn respond_host_key(&self, request_id: &str, accept: bool) -> AppResult<()> {
        if let Some(tx) = self.pending_host_keys.lock().remove(request_id) {
            let _ = tx.send(accept);
            Ok(())
        } else {
            Err(AppError::NotFound(
                "Host key verification request expired or already handled".to_string(),
            ))
        }
    }

    pub async fn get_session(&self, connection_id: &str) -> AppResult<Arc<SshSessionEntry>> {
        let map = self.sessions.read().await;
        map.get(connection_id)
            .cloned()
            .ok_or_else(|| AppError::NotFound(format!("SSH session {connection_id} is not active")))
    }

    pub async fn find_session_by_profile(&self, profile_id: &str) -> Option<Arc<SshSessionEntry>> {
        let map = self.sessions.read().await;
        map.values()
            .find(|s| s.profile.id == profile_id)
            .cloned()
    }

    pub async fn connect_profile(
        &self,
        app_handle: AppHandle,
        profile_id: &str,
        password_override: Option<String>,
        passphrase_override: Option<String>,
    ) -> AppResult<ActiveSessionInfo> {
        // Check if an active healthy session for this profile already exists
        if let Some(existing) = self.find_session_by_profile(profile_id).await {
            let is_closed = existing.handle.lock().await.is_closed();
            if !is_closed {
                return Ok(Self::to_session_info(&existing));
            } else {
                self.sessions.write().await.remove(&existing.connection_id);
            }
        }

        let profile = self
            .db
            .get_profile(profile_id)?
            .ok_or_else(|| AppError::NotFound(format!("Server profile {profile_id} not found")))?;

        let (effective_hostname, effective_username) =
            resolve_target_host_and_user(&profile.hostname, &profile.username);

        let connection_id = Uuid::new_v4().to_string();
        let remote_forwards = Arc::new(RwLock::new(HashMap::new()));

        let config = Arc::new(client::Config {
            inactivity_timeout: Some(Duration::from_secs(3600)),
            keepalive_interval: Some(Duration::from_secs(20)),
            keepalive_max: 3,
            window_size: 2 * 1024 * 1024,
            maximum_packet_size: 65536,
            ..Default::default()
        });

        let handler = SshClientHandler {
            connection_id: connection_id.clone(),
            hostname: effective_hostname.clone(),
            port: profile.port,
            db: self.db.clone(),
            app_handle: app_handle.clone(),
            pending_host_keys: self.pending_host_keys.clone(),
            remote_forwards: remote_forwards.clone(),
            sessions_map: self.sessions.clone(),
        };

        let addr = (effective_hostname.as_str(), profile.port);
        let timeout_dur = Duration::from_secs(profile.timeout_secs.max(5));

        let mut handle = match tokio::time::timeout(
            timeout_dur,
            client::connect(config, addr, handler),
        )
        .await
        {
            Ok(Ok(h)) => h,
            Ok(Err(russh::Error::UnknownKey)) => {
                let err = AppError::HostKeyRejected(format!(
                    "Host key verification rejected for {}:{}",
                    effective_hostname, profile.port
                ));
                let _ = self
                    .db
                    .record_connection_history(&profile, "rejected_host_key", Some(&err.to_string()));
                return Err(err);
            }
            Ok(Err(e)) => {
                let err = AppError::Ssh(format!(
                    "Failed to connect to {}:{}: {}",
                    effective_hostname, profile.port, e
                ));
                let _ = self
                    .db
                    .record_connection_history(&profile, "failed", Some(&err.to_string()));
                return Err(err);
            }
            Err(_) => {
                let err = AppError::Ssh(format!(
                    "Connection timed out after {}s ({}:{})",
                    profile.timeout_secs, effective_hostname, profile.port
                ));
                let _ = self
                    .db
                    .record_connection_history(&profile, "timeout", Some(&err.to_string()));
                return Err(err);
            }
        };

        // Perform SSH authentication
        let auth_ok = match profile.auth_method {
            AuthMethod::Password => {
                let secret_opt = match password_override {
                    Some(pw) if !pw.is_empty() => Some(pw),
                    _ => credentials::get_secret(&profile.id, "password")?,
                };

                match secret_opt {
                    Some(secret) => {
                        let pw_ok = handle
                            .authenticate_password(&effective_username, secret.clone())
                            .await
                            .map_err(|e| AppError::Auth(e.to_string()))?;
                        if pw_ok {
                            true
                        } else {
                            // Fallback to keyboard-interactive (widely used by PAM / Bastion proxies)
                            Self::authenticate_keyboard_interactive(
                                &mut handle,
                                &effective_username,
                                &secret,
                            )
                            .await?
                        }
                    }
                    None => {
                        // Allow passwordless / PAM interactive proxy login
                        let none_ok = handle
                            .authenticate_none(&effective_username)
                            .await
                            .unwrap_or(false);
                        if none_ok {
                            true
                        } else {
                            Self::authenticate_keyboard_interactive(
                                &mut handle,
                                &effective_username,
                                "",
                            )
                            .await
                            .unwrap_or(false)
                        }
                    }
                }
            }
            AuthMethod::PrivateKey => {
                let key_path = profile.private_key_path.as_deref().ok_or_else(|| {
                    AppError::Validation("Private key path is not configured".to_string())
                })?;
                if !Path::new(key_path).exists() {
                    return Err(AppError::Validation(format!(
                        "Private key file does not exist: {key_path}"
                    )));
                }
                let passphrase = match passphrase_override {
                    Some(pp) if !pp.is_empty() => Some(pp),
                    _ => credentials::get_secret(&profile.id, "passphrase")?,
                };

                let key_pair =
                    russh_keys::load_secret_key(key_path, passphrase.as_deref()).map_err(|e| {
                        AppError::Auth(format!("Unable to load private key ({key_path}): {e}"))
                    })?;

                // For RSA keys, upgrade signature hash to RSA-SHA2-512 / RSA-SHA2-256 when needed
                let key_pair = match key_pair {
                    KeyPair::RSA { key, .. } => KeyPair::RSA {
                        key,
                        hash: SignatureHash::SHA2_512,
                    },
                    other => other,
                };

                handle
                    .authenticate_publickey(&effective_username, Arc::new(key_pair))
                    .await
                    .map_err(|e| AppError::Auth(e.to_string()))?
            }
            AuthMethod::Agent => {
                Self::authenticate_with_agent(&mut handle, &effective_username).await?
            }
        };

        if !auth_ok {
            let target_display = if effective_username.is_empty() {
                effective_hostname.clone()
            } else {
                format!("{effective_username}@{effective_hostname}")
            };
            let err = AppError::Auth(format!(
                "Authentication rejected by server for {target_display}"
            ));
            let _ = self
                .db
                .record_connection_history(&profile, "auth_failed", Some(&err.to_string()));
            return Err(err);
        }

        let _ = self.db.touch_profile_connected(&profile.id);
        let _ = self.db.record_connection_history(&profile, "connected", None);

        let entry = Arc::new(SshSessionEntry {
            connection_id: connection_id.clone(),
            profile,
            connected_at: Utc::now().to_rfc3339(),
            handle: tokio::sync::Mutex::new(handle),
            remote_forwards,
            active_ptys: AtomicUsize::new(0),
            active_tunnels: AtomicUsize::new(0),
        });

        self.sessions
            .write()
            .await
            .insert(connection_id.clone(), entry.clone());

        Ok(Self::to_session_info(&entry))
    }

    async fn authenticate_keyboard_interactive(
        handle: &mut Handle<SshClientHandler>,
        username: &str,
        secret: &str,
    ) -> AppResult<bool> {
        let mut resp = handle
            .authenticate_keyboard_interactive_start(username, None)
            .await
            .map_err(|e| AppError::Auth(e.to_string()))?;

        for _ in 0..6 {
            match resp {
                KeyboardInteractiveAuthResponse::Success => return Ok(true),
                KeyboardInteractiveAuthResponse::Failure => return Ok(false),
                KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                    let answers = prompts.iter().map(|_| secret.to_string()).collect();
                    resp = handle
                        .authenticate_keyboard_interactive_respond(answers)
                        .await
                        .map_err(|e| AppError::Auth(e.to_string()))?;
                }
            }
        }
        Ok(false)
    }

    #[cfg(windows)]
    async fn authenticate_with_agent(
        handle: &mut Handle<SshClientHandler>,
        username: &str,
    ) -> AppResult<bool> {
        // 1. Try Windows OpenSSH Agent named pipe
        if let Ok(mut agent) =
            AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await
        {
            if let Ok(identities) = agent.request_identities().await {
                for pubkey in identities {
                    let (returned_agent, res) =
                        handle.authenticate_future(username, pubkey, agent).await;
                    agent = returned_agent;
                    if let Ok(true) = res {
                        return Ok(true);
                    }
                }
            }
        }

        // 2. Try PuTTY Pageant as fallback on Windows
        let mut pageant = AgentClient::connect_pageant().await;
        if let Ok(identities) = pageant.request_identities().await {
            for pubkey in identities {
                let (returned_agent, res) =
                    handle.authenticate_future(username, pubkey, pageant).await;
                pageant = returned_agent;
                if let Ok(true) = res {
                    return Ok(true);
                }
            }
        }

        Err(AppError::Auth(
            "No accepted identities found in Windows OpenSSH Agent or Pageant".to_string(),
        ))
    }

    #[cfg(unix)]
    async fn authenticate_with_agent(
        handle: &mut Handle<SshClientHandler>,
        username: &str,
    ) -> AppResult<bool> {
        let mut agent = AgentClient::connect_env()
            .await
            .map_err(|e| AppError::Auth(format!("Failed to connect to SSH_AUTH_SOCK: {e}")))?;
        let identities = agent
            .request_identities()
            .await
            .map_err(|e| AppError::Auth(format!("Failed to list SSH agent keys: {e}")))?;
        for pubkey in identities {
            let (returned_agent, res) = handle.authenticate_future(username, pubkey, agent).await;
            agent = returned_agent;
            if let Ok(true) = res {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub async fn open_channel(&self, connection_id: &str) -> AppResult<Channel<Msg>> {
        let session = self.get_session(connection_id).await?;
        let guard = session.handle.lock().await;
        guard
            .channel_open_session()
            .await
            .map_err(|e| AppError::Ssh(format!("Failed to open SSH channel: {e}")))
    }

    pub async fn open_direct_tcpip(
        &self,
        connection_id: &str,
        dest_host: &str,
        dest_port: u16,
        orig_host: &str,
        orig_port: u16,
    ) -> AppResult<Channel<Msg>> {
        let session = self.get_session(connection_id).await?;
        let guard = session.handle.lock().await;
        guard
            .channel_open_direct_tcpip(
                dest_host,
                dest_port as u32,
                orig_host,
                orig_port as u32,
            )
            .await
            .map_err(|e| AppError::Tunnel(format!("Direct TCP/IP channel failed: {e}")))
    }

    pub async fn disconnect(&self, connection_id: &str) -> AppResult<()> {
        if let Some(entry) = self.sessions.write().await.remove(connection_id) {
            let guard = entry.handle.lock().await;
            let _ = guard
                .disconnect(russh::Disconnect::ByApplication, "User disconnected", "en")
                .await;
        }
        Ok(())
    }

    pub async fn list_active_sessions(&self) -> Vec<ActiveSessionInfo> {
        let mut dead_ids = Vec::new();
        let mut out = Vec::new();
        {
            let map = self.sessions.read().await;
            for (id, entry) in map.iter() {
                if let Ok(guard) = entry.handle.try_lock() {
                    if guard.is_closed() {
                        dead_ids.push(id.clone());
                        continue;
                    }
                }
                out.push(Self::to_session_info(entry));
            }
        }
        if !dead_ids.is_empty() {
            let mut write_map = self.sessions.write().await;
            for d in dead_ids {
                write_map.remove(&d);
            }
        }
        out
    }

    fn to_session_info(entry: &SshSessionEntry) -> ActiveSessionInfo {
        ActiveSessionInfo {
            connection_id: entry.connection_id.clone(),
            profile_id: entry.profile.id.clone(),
            profile_name: entry.profile.name.clone(),
            hostname: entry.profile.hostname.clone(),
            port: entry.profile.port,
            username: entry.profile.username.clone(),
            status: "connected".to_string(),
            connected_at: entry.connected_at.clone(),
            active_pty_count: entry.active_ptys.load(Ordering::Relaxed),
            active_tunnel_count: entry.active_tunnels.load(Ordering::Relaxed),
        }
    }
}

/// Resolves `(effective_hostname, effective_username)` for standard and PAM/bastion SSH targets.
/// When `profile_username` is empty and `profile_hostname` contains `@`, splits on the *last* `@`
/// so jump/bastion targets like `jump[admin@10.0.0.10]@bastion.example.com` resolve cleanly to:
/// - hostname: `bastion.example.com`
/// - username: `jump[admin@10.0.0.10]`
pub fn resolve_target_host_and_user(
    profile_hostname: &str,
    profile_username: &str,
) -> (String, String) {
    let raw_host = profile_hostname.trim();
    let raw_user = profile_username.trim();
    if !raw_user.is_empty() {
        return (raw_host.to_string(), raw_user.to_string());
    }
    if let Some((user_part, host_part)) = raw_host.rsplit_once('@') {
        if !user_part.is_empty() && !host_part.is_empty() {
            return (host_part.to_string(), user_part.to_string());
        }
    }
    (raw_host.to_string(), String::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_pam_proxy_target_without_username() {
        let (host, user) =
            resolve_target_host_and_user("jump[admin@10.0.0.10]@bastion.example.com", "");
        assert_eq!(host, "bastion.example.com");
        assert_eq!(user, "jump[admin@10.0.0.10]");

        let (host2, user2) = resolve_target_host_and_user("bastion.example.com", "");
        assert_eq!(host2, "bastion.example.com");
        assert_eq!(user2, "");

        let (host3, user3) = resolve_target_host_and_user("10.0.0.5", "ubuntu");
        assert_eq!(host3, "10.0.0.5");
        assert_eq!(user3, "ubuntu");
    }
}
