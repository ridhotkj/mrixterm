use crate::error::AppResult;
use crate::models::{
    AuthMethod, CommandSnippet, CommandSnippetInput, ConnectionHistoryEntry, KnownHostEntry,
    ServerGroup, ServerProfile, ServerProfileInput, TunnelConfig, TunnelInput, TunnelType,
    UiPreferences, WorkspaceSession,
};
use chrono::Utc;
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostKeyCheckOutcome {
    Matched,
    Unknown,
    Changed { previous_fingerprint: String },
}

impl Database {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.initialize()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.initialize()?;
        Ok(db)
    }

    fn initialize(&self) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS server_groups (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                parent_id TEXT REFERENCES server_groups(id) ON DELETE CASCADE,
                color TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS server_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                hostname TEXT NOT NULL,
                port INTEGER NOT NULL DEFAULT 22,
                username TEXT NOT NULL,
                auth_method TEXT NOT NULL DEFAULT 'password',
                private_key_path TEXT,
                has_passphrase INTEGER NOT NULL DEFAULT 0,
                has_saved_secret INTEGER NOT NULL DEFAULT 0,
                group_id TEXT REFERENCES server_groups(id) ON DELETE SET NULL,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                timeout_secs INTEGER NOT NULL DEFAULT 15,
                color_tag TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                last_connected_at TEXT
            );

            CREATE TABLE IF NOT EXISTS known_hosts (
                id TEXT PRIMARY KEY,
                hostname TEXT NOT NULL,
                port INTEGER NOT NULL,
                key_type TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                public_key_base64 TEXT NOT NULL,
                first_seen_at TEXT NOT NULL,
                last_seen_at TEXT NOT NULL,
                UNIQUE(hostname, port)
            );

            CREATE TABLE IF NOT EXISTS connection_history (
                id TEXT PRIMARY KEY,
                profile_id TEXT NOT NULL,
                profile_name TEXT NOT NULL,
                hostname TEXT NOT NULL,
                port INTEGER NOT NULL,
                username TEXT NOT NULL,
                status TEXT NOT NULL,
                connected_at TEXT NOT NULL,
                error_message TEXT
            );

            CREATE TABLE IF NOT EXISTS tunnels (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                profile_id TEXT NOT NULL REFERENCES server_profiles(id) ON DELETE CASCADE,
                tunnel_type TEXT NOT NULL,
                local_bind_address TEXT NOT NULL DEFAULT '127.0.0.1',
                local_port INTEGER NOT NULL,
                destination_host TEXT,
                destination_port INTEGER,
                remote_bind_address TEXT,
                auto_start INTEGER NOT NULL DEFAULT 0,
                auto_reconnect INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS command_snippets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                command TEXT NOT NULL,
                description TEXT,
                is_destructive INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS workspace_sessions (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                layout_json TEXT NOT NULL,
                is_last_active INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ui_preferences (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            ",
        )?;

        // Idempotent schema migrations for existing SQLite databases
        let _ = conn.execute(
            "ALTER TABLE server_groups ADD COLUMN parent_id TEXT REFERENCES server_groups(id) ON DELETE CASCADE",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE server_profiles ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
            [],
        );

        drop(conn);
        self.seed_default_snippets()?;
        Ok(())
    }

    fn seed_default_snippets(&self) -> AppResult<()> {
        let conn = self.conn.lock();
        let count: i64 =
            conn.query_row("SELECT COUNT(*) FROM command_snippets", [], |r| r.get(0))?;
        if count > 0 {
            return Ok(());
        }

        let now = Utc::now().to_rfc3339();
        let defaults = [
            (
                "System Update (Debian/Ubuntu)",
                "System Updates",
                "sudo apt-get update && sudo apt-get upgrade -y",
                "Refresh APT repositories and apply available package updates",
                false,
            ),
            (
                "Docker Running Containers",
                "Docker Management",
                "docker ps --format 'table {{.ID}}\\t{{.Names}}\\t{{.Status}}\\t{{.Ports}}'",
                "Display active Docker containers in a clean aligned table",
                false,
            ),
            (
                "Docker Prune Unused Resources",
                "Docker Management",
                "docker system prune -af",
                "Remove all stopped containers, unused networks, and dangling images",
                true,
            ),
            (
                "Failed Systemd Units",
                "Service Status",
                "systemctl --failed --no-pager",
                "List systemd units currently in a failed state",
                false,
            ),
            (
                "Disk Space & Inode Summary",
                "Disk Inspection",
                "df -hT && echo '---' && df -i",
                "Show filesystem disk capacity and inode utilization",
                false,
            ),
            (
                "Listening TCP/UDP Sockets",
                "Network Diagnostics",
                "ss -tulnp",
                "List listening TCP and UDP network sockets with process info",
                false,
            ),
            (
                "Proxmox VM & Container List",
                "Proxmox Administration",
                "qm list && echo '---' && pct list",
                "Display QEMU virtual machines and LXC containers on a Proxmox node",
                false,
            ),
        ];

        for (name, category, command, desc, destructive) in defaults {
            conn.execute(
                "INSERT INTO command_snippets (id, name, category, command, description, is_destructive, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    Uuid::new_v4().to_string(),
                    name,
                    category,
                    command,
                    desc,
                    if destructive { 1 } else { 0 },
                    now,
                    now
                ],
            )?;
        }
        Ok(())
    }

    // ---- Server Groups ----
    pub fn list_groups(&self) -> AppResult<Vec<ServerGroup>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, parent_id, color, sort_order FROM server_groups ORDER BY sort_order ASC, name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ServerGroup {
                id: row.get(0)?,
                name: row.get(1)?,
                parent_id: row.get(2)?,
                color: row.get(3)?,
                sort_order: row.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn save_group(
        &self,
        id: Option<String>,
        name: String,
        parent_id: Option<String>,
        color: Option<String>,
        sort_order: i32,
    ) -> AppResult<ServerGroup> {
        let conn = self.conn.lock();
        let group_id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
        if parent_id.as_deref() == Some(group_id.as_str()) {
            return Err(crate::error::AppError::Validation(
                "A folder cannot be its own parent".to_string(),
            ));
        }
        conn.execute(
            "INSERT INTO server_groups (id, name, parent_id, color, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id, color = excluded.color, sort_order = excluded.sort_order",
            params![group_id, name, parent_id, color, sort_order],
        )?;
        Ok(ServerGroup {
            id: group_id,
            name,
            parent_id,
            color,
            sort_order,
        })
    }

    pub fn reorder_groups(
        &self,
        ordered_ids: &[String],
        parent_id: Option<&str>,
    ) -> AppResult<()> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        for (idx, gid) in ordered_ids.iter().enumerate() {
            if parent_id == Some(gid.as_str()) {
                continue;
            }
            tx.execute(
                "UPDATE server_groups SET parent_id = ?1, sort_order = ?2 WHERE id = ?3",
                params![parent_id, idx as i32, gid],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn delete_group(&self, group_id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM server_groups WHERE id = ?1", params![group_id])?;
        Ok(())
    }

    // ---- Server Profiles ----
    pub fn list_profiles(&self) -> AppResult<Vec<ServerProfile>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, hostname, port, username, auth_method, private_key_path,
                    has_passphrase, has_saved_secret, group_id, is_favorite, timeout_secs,
                    color_tag, sort_order, created_at, updated_at, last_connected_at
             FROM server_profiles
             ORDER BY sort_order ASC, is_favorite DESC, name ASC",
        )?;
        let rows = stmt.query_map([], Self::map_profile_row)?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn get_profile(&self, profile_id: &str) -> AppResult<Option<ServerProfile>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, hostname, port, username, auth_method, private_key_path,
                    has_passphrase, has_saved_secret, group_id, is_favorite, timeout_secs,
                    color_tag, sort_order, created_at, updated_at, last_connected_at
             FROM server_profiles
             WHERE id = ?1",
        )?;
        Ok(stmt
            .query_row(params![profile_id], Self::map_profile_row)
            .optional()?)
    }

    pub fn reorder_profiles(
        &self,
        ordered_ids: &[String],
        group_id: Option<&str>,
    ) -> AppResult<()> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        for (idx, pid) in ordered_ids.iter().enumerate() {
            tx.execute(
                "UPDATE server_profiles SET group_id = ?1, sort_order = ?2 WHERE id = ?3",
                params![group_id, idx as i32, pid],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    fn map_profile_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ServerProfile> {
        let auth_str: String = row.get(5)?;
        Ok(ServerProfile {
            id: row.get(0)?,
            name: row.get(1)?,
            hostname: row.get(2)?,
            port: row.get::<_, u16>(3)?,
            username: row.get(4)?,
            auth_method: AuthMethod::from_str(&auth_str),
            private_key_path: row.get(6)?,
            has_passphrase: row.get::<_, i32>(7)? != 0,
            has_saved_secret: row.get::<_, i32>(8)? != 0,
            group_id: row.get(9)?,
            is_favorite: row.get::<_, i32>(10)? != 0,
            timeout_secs: row.get::<_, u64>(11)?,
            color_tag: row.get(12)?,
            sort_order: row.get::<_, i32>(13)?,
            created_at: row.get(14)?,
            updated_at: row.get(15)?,
            last_connected_at: row.get(16)?,
        })
    }

    pub fn upsert_profile(
        &self,
        input: &ServerProfileInput,
        has_passphrase: bool,
        has_saved_secret: bool,
    ) -> AppResult<ServerProfile> {
        let now = Utc::now().to_rfc3339();
        let profile_id = input
            .id
            .clone()
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        {
            let conn = self.conn.lock();
            conn.execute(
                "INSERT INTO server_profiles (
                    id, name, hostname, port, username, auth_method, private_key_path,
                    has_passphrase, has_saved_secret, group_id, is_favorite, timeout_secs,
                    color_tag, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    hostname = excluded.hostname,
                    port = excluded.port,
                    username = excluded.username,
                    auth_method = excluded.auth_method,
                    private_key_path = excluded.private_key_path,
                    has_passphrase = excluded.has_passphrase,
                    has_saved_secret = excluded.has_saved_secret,
                    group_id = excluded.group_id,
                    is_favorite = excluded.is_favorite,
                    timeout_secs = excluded.timeout_secs,
                    color_tag = excluded.color_tag,
                    updated_at = excluded.updated_at",
                params![
                    profile_id,
                    input.name.trim(),
                    input.hostname.trim(),
                    input.port,
                    input.username.trim(),
                    input.auth_method.as_str(),
                    input.private_key_path,
                    if has_passphrase { 1 } else { 0 },
                    if has_saved_secret { 1 } else { 0 },
                    input.group_id,
                    if input.is_favorite { 1 } else { 0 },
                    input.timeout_secs.max(3),
                    input.color_tag,
                    now,
                    now,
                ],
            )?;
        }

        self.get_profile(&profile_id)?
            .ok_or_else(|| crate::error::AppError::NotFound("Saved profile not found".to_string()))
    }

    pub fn duplicate_profile(&self, source_id: &str) -> AppResult<ServerProfile> {
        let existing = self.get_profile(source_id)?.ok_or_else(|| {
            crate::error::AppError::NotFound(format!("Profile {source_id} not found"))
        })?;
        let input = ServerProfileInput {
            id: None,
            name: format!("{} (Copy)", existing.name),
            hostname: existing.hostname,
            port: existing.port,
            username: existing.username,
            auth_method: existing.auth_method,
            password: None,
            private_key_path: existing.private_key_path,
            passphrase: None,
            clear_saved_secret: Some(false),
            group_id: existing.group_id,
            is_favorite: existing.is_favorite,
            timeout_secs: existing.timeout_secs,
            color_tag: existing.color_tag,
        };
        self.upsert_profile(&input, false, false)
    }

    pub fn toggle_favorite(&self, profile_id: &str, is_favorite: bool) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE server_profiles SET is_favorite = ?1, updated_at = ?2 WHERE id = ?3",
            params![if is_favorite { 1 } else { 0 }, Utc::now().to_rfc3339(), profile_id],
        )?;
        Ok(())
    }

    pub fn touch_profile_connected(&self, profile_id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE server_profiles SET last_connected_at = ?1 WHERE id = ?2",
            params![now, profile_id],
        )?;
        Ok(())
    }

    pub fn delete_profile(&self, profile_id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM server_profiles WHERE id = ?1",
            params![profile_id],
        )?;
        Ok(())
    }

    // ---- Connection History ----
    pub fn record_connection_history(
        &self,
        profile: &ServerProfile,
        status: &str,
        error_message: Option<&str>,
    ) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO connection_history (id, profile_id, profile_name, hostname, port, username, status, connected_at, error_message)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                Uuid::new_v4().to_string(),
                profile.id,
                profile.name,
                profile.hostname,
                profile.port,
                profile.username,
                status,
                Utc::now().to_rfc3339(),
                error_message,
            ],
        )?;
        // Keep history trimmed to most recent 200 entries
        conn.execute(
            "DELETE FROM connection_history WHERE id NOT IN (
                SELECT id FROM connection_history ORDER BY connected_at DESC LIMIT 200
            )",
            [],
        )?;
        Ok(())
    }

    pub fn list_connection_history(&self, limit: usize) -> AppResult<Vec<ConnectionHistoryEntry>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, profile_id, profile_name, hostname, port, username, status, connected_at, error_message
             FROM connection_history
             ORDER BY connected_at DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            Ok(ConnectionHistoryEntry {
                id: row.get(0)?,
                profile_id: row.get(1)?,
                profile_name: row.get(2)?,
                hostname: row.get(3)?,
                port: row.get(4)?,
                username: row.get(5)?,
                status: row.get(6)?,
                connected_at: row.get(7)?,
                error_message: row.get(8)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    // ---- Known Hosts ----
    pub fn check_known_host(
        &self,
        hostname: &str,
        port: u16,
        public_key_base64: &str,
    ) -> AppResult<HostKeyCheckOutcome> {
        let conn = self.conn.lock();
        let existing: Option<(String, String)> = conn
            .query_row(
                "SELECT fingerprint, public_key_base64 FROM known_hosts WHERE hostname = ?1 AND port = ?2",
                params![hostname, port],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        match existing {
            None => Ok(HostKeyCheckOutcome::Unknown),
            Some((prev_fp, prev_b64)) => {
                if prev_b64 == public_key_base64 {
                    conn.execute(
                        "UPDATE known_hosts SET last_seen_at = ?1 WHERE hostname = ?2 AND port = ?3",
                        params![Utc::now().to_rfc3339(), hostname, port],
                    )?;
                    Ok(HostKeyCheckOutcome::Matched)
                } else {
                    Ok(HostKeyCheckOutcome::Changed {
                        previous_fingerprint: prev_fp,
                    })
                }
            }
        }
    }

    pub fn save_known_host(
        &self,
        hostname: &str,
        port: u16,
        key_type: &str,
        fingerprint: &str,
        public_key_base64: &str,
    ) -> AppResult<()> {
        let conn = self.conn.lock();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO known_hosts (id, hostname, port, key_type, fingerprint, public_key_base64, first_seen_at, last_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(hostname, port) DO UPDATE SET
                key_type = excluded.key_type,
                fingerprint = excluded.fingerprint,
                public_key_base64 = excluded.public_key_base64,
                last_seen_at = excluded.last_seen_at",
            params![
                Uuid::new_v4().to_string(),
                hostname,
                port,
                key_type,
                fingerprint,
                public_key_base64,
                now,
                now,
            ],
        )?;
        Ok(())
    }

    pub fn list_known_hosts(&self) -> AppResult<Vec<KnownHostEntry>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, hostname, port, key_type, fingerprint, public_key_base64, first_seen_at, last_seen_at
             FROM known_hosts
             ORDER BY hostname ASC, port ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(KnownHostEntry {
                id: row.get(0)?,
                hostname: row.get(1)?,
                port: row.get(2)?,
                key_type: row.get(3)?,
                fingerprint: row.get(4)?,
                public_key_base64: row.get(5)?,
                first_seen_at: row.get(6)?,
                last_seen_at: row.get(7)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn delete_known_host(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM known_hosts WHERE id = ?1", params![id])?;
        Ok(())
    }

    // ---- Tunnels ----
    pub fn list_tunnels(&self) -> AppResult<Vec<TunnelConfig>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, profile_id, tunnel_type, local_bind_address, local_port,
                    destination_host, destination_port, remote_bind_address, auto_start,
                    auto_reconnect, created_at
             FROM tunnels
             ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], Self::map_tunnel_row)?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn list_tunnels_for_profile(&self, profile_id: &str) -> AppResult<Vec<TunnelConfig>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, profile_id, tunnel_type, local_bind_address, local_port,
                    destination_host, destination_port, remote_bind_address, auto_start,
                    auto_reconnect, created_at
             FROM tunnels
             WHERE profile_id = ?1
             ORDER BY name ASC",
        )?;
        let rows = stmt.query_map(params![profile_id], Self::map_tunnel_row)?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn get_tunnel(&self, tunnel_id: &str) -> AppResult<Option<TunnelConfig>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, profile_id, tunnel_type, local_bind_address, local_port,
                    destination_host, destination_port, remote_bind_address, auto_start,
                    auto_reconnect, created_at
             FROM tunnels WHERE id = ?1",
        )?;
        Ok(stmt
            .query_row(params![tunnel_id], Self::map_tunnel_row)
            .optional()?)
    }

    fn map_tunnel_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TunnelConfig> {
        let t_str: String = row.get(3)?;
        Ok(TunnelConfig {
            id: row.get(0)?,
            name: row.get(1)?,
            profile_id: row.get(2)?,
            tunnel_type: TunnelType::from_str(&t_str),
            local_bind_address: row.get(4)?,
            local_port: row.get(5)?,
            destination_host: row.get(6)?,
            destination_port: row.get(7)?,
            remote_bind_address: row.get(8)?,
            auto_start: row.get::<_, i32>(9)? != 0,
            auto_reconnect: row.get::<_, i32>(10)? != 0,
            created_at: row.get(11)?,
        })
    }

    pub fn upsert_tunnel(&self, input: &TunnelInput) -> AppResult<TunnelConfig> {
        let id = input
            .id
            .clone()
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock();
            conn.execute(
                "INSERT INTO tunnels (
                    id, name, profile_id, tunnel_type, local_bind_address, local_port,
                    destination_host, destination_port, remote_bind_address, auto_start,
                    auto_reconnect, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    profile_id = excluded.profile_id,
                    tunnel_type = excluded.tunnel_type,
                    local_bind_address = excluded.local_bind_address,
                    local_port = excluded.local_port,
                    destination_host = excluded.destination_host,
                    destination_port = excluded.destination_port,
                    remote_bind_address = excluded.remote_bind_address,
                    auto_start = excluded.auto_start,
                    auto_reconnect = excluded.auto_reconnect",
                params![
                    id,
                    input.name.trim(),
                    input.profile_id,
                    input.tunnel_type.as_str(),
                    input.local_bind_address.trim(),
                    input.local_port,
                    input.destination_host,
                    input.destination_port,
                    input.remote_bind_address,
                    if input.auto_start { 1 } else { 0 },
                    if input.auto_reconnect { 1 } else { 0 },
                    now,
                ],
            )?;
        }
        self.get_tunnel(&id)?
            .ok_or_else(|| crate::error::AppError::NotFound("Tunnel not found".to_string()))
    }

    pub fn delete_tunnel(&self, tunnel_id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM tunnels WHERE id = ?1", params![tunnel_id])?;
        Ok(())
    }

    // ---- Command Snippets ----
    pub fn list_snippets(&self) -> AppResult<Vec<CommandSnippet>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, category, command, description, is_destructive, created_at, updated_at
             FROM command_snippets
             ORDER BY category ASC, name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(CommandSnippet {
                id: row.get(0)?,
                name: row.get(1)?,
                category: row.get(2)?,
                command: row.get(3)?,
                description: row.get(4)?,
                is_destructive: row.get::<_, i32>(5)? != 0,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn upsert_snippet(&self, input: &CommandSnippetInput) -> AppResult<CommandSnippet> {
        let id = input
            .id
            .clone()
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO command_snippets (id, name, category, command, description, is_destructive, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                category = excluded.category,
                command = excluded.command,
                description = excluded.description,
                is_destructive = excluded.is_destructive,
                updated_at = excluded.updated_at",
            params![
                id,
                input.name.trim(),
                input.category.trim(),
                input.command,
                input.description,
                if input.is_destructive { 1 } else { 0 },
                now,
                now,
            ],
        )?;
        Ok(CommandSnippet {
            id,
            name: input.name.trim().to_string(),
            category: input.category.trim().to_string(),
            command: input.command.clone(),
            description: input.description.clone(),
            is_destructive: input.is_destructive,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn delete_snippet(&self, snippet_id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM command_snippets WHERE id = ?1",
            params![snippet_id],
        )?;
        Ok(())
    }

    // ---- Workspace Sessions ----
    pub fn list_workspaces(&self) -> AppResult<Vec<WorkspaceSession>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, layout_json, is_last_active, updated_at
             FROM workspace_sessions
             ORDER BY is_last_active DESC, updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(WorkspaceSession {
                id: row.get(0)?,
                name: row.get(1)?,
                layout_json: row.get(2)?,
                is_last_active: row.get::<_, i32>(3)? != 0,
                updated_at: row.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn save_workspace(
        &self,
        id: Option<String>,
        name: String,
        layout_json: String,
        is_last_active: bool,
    ) -> AppResult<WorkspaceSession> {
        let conn = self.conn.lock();
        let ws_id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
        let now = Utc::now().to_rfc3339();
        if is_last_active {
            conn.execute("UPDATE workspace_sessions SET is_last_active = 0", [])?;
        }
        conn.execute(
            "INSERT INTO workspace_sessions (id, name, layout_json, is_last_active, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                layout_json = excluded.layout_json,
                is_last_active = excluded.is_last_active,
                updated_at = excluded.updated_at",
            params![ws_id, name, layout_json, if is_last_active { 1 } else { 0 }, now],
        )?;
        Ok(WorkspaceSession {
            id: ws_id,
            name,
            layout_json,
            is_last_active,
            updated_at: now,
        })
    }

    pub fn delete_workspace(&self, ws_id: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM workspace_sessions WHERE id = ?1",
            params![ws_id],
        )?;
        Ok(())
    }

    // ---- UI Preferences ----
    pub fn get_preferences(&self) -> AppResult<UiPreferences> {
        let conn = self.conn.lock();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM ui_preferences WHERE key = 'global'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(UiPreferences::default()),
        }
    }

    pub fn save_preferences(&self, prefs: &UiPreferences) -> AppResult<()> {
        let conn = self.conn.lock();
        let json = serde_json::to_string(prefs)
            .map_err(|e| crate::error::AppError::Validation(e.to_string()))?;
        conn.execute(
            "INSERT INTO ui_preferences (key, value_json) VALUES ('global', ?1)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![json],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_profile_crud_and_known_hosts() {
        let db = Database::open_in_memory().expect("in-memory db");
        let input = ServerProfileInput {
            id: None,
            name: "Prod App 01".to_string(),
            hostname: "10.0.10.21".to_string(),
            port: 2222,
            username: "ubuntu".to_string(),
            auth_method: AuthMethod::PrivateKey,
            password: None,
            private_key_path: Some("C:/Users/admin/.ssh/id_ed25519".to_string()),
            passphrase: None,
            clear_saved_secret: None,
            group_id: None,
            is_favorite: true,
            timeout_secs: 20,
            color_tag: Some("#38bdf8".to_string()),
        };

        let saved = db.upsert_profile(&input, false, false).expect("save");
        assert_eq!(saved.name, "Prod App 01");
        assert_eq!(saved.port, 2222);

        let copy = db.duplicate_profile(&saved.id).expect("duplicate");
        assert_eq!(copy.name, "Prod App 01 (Copy)");
        assert_ne!(copy.id, saved.id);

        // Known host verification lifecycle: Unknown -> Matched -> Changed
        let status1 = db
            .check_known_host("10.0.10.21", 2222, "AAAA_KEY_1")
            .expect("check1");
        assert_eq!(status1, HostKeyCheckOutcome::Unknown);

        db.save_known_host("10.0.10.21", 2222, "ssh-ed25519", "SHA256:fp1", "AAAA_KEY_1")
            .expect("save kh");

        let status2 = db
            .check_known_host("10.0.10.21", 2222, "AAAA_KEY_1")
            .expect("check2");
        assert_eq!(status2, HostKeyCheckOutcome::Matched);

        let status3 = db
            .check_known_host("10.0.10.21", 2222, "BBBB_KEY_2")
            .expect("check3");
        assert_eq!(
            status3,
            HostKeyCheckOutcome::Changed {
                previous_fingerprint: "SHA256:fp1".to_string()
            }
        );

        // Default command snippets seeded
        let snippets = db.list_snippets().expect("snippets");
        assert!(snippets.len() >= 5);
    }
}
