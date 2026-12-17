# MRIXTERM — Modern Remote Infrastructure & X-Terminal Management

**MRIXTERM** is a native, offline-first, all-in-one SSH & remote server management desktop application built with **Tauri 2**, **Rust**, **React 18**, **TypeScript**, **Tailwind CSS**, **xterm.js**, **Monaco Editor**, and **SQLite**.

Inspired by MobaXterm, Termius, WinSCP, and Apache Guacamole, MRIXTERM unifies multi-server SSH terminals, split-pane layouts, multi-host Broadcast Input, graphical SSH Port Forwarding (`-L`, `-R`, `-D` SOCKS5), a dual-pane SFTP file manager, a built-in offline Monaco remote code editor, command snippets, and agentless Linux server monitoring into a single dark-first workspace — with **zero artificial session limits**, **zero cloud account requirements**, and **zero AI integrations**.

---

## Screenshots

> Place or capture live screenshots inside the [`img/`](./img/) folder:
> - `img/workspace-main.png` — Multi-tab & split-pane SSH terminal workspace with Broadcast Mode
> - `img/sftp-manager.png` — Dual-pane Local ↔ Remote SFTP file manager & transfer queue
> - `img/port-forwarding.png` — Graphical SSH Port Forwarding (`-L`, `-R`, `-D` SOCKS5) manager
> - `img/remote-editor.png` — Built-in offline Monaco Editor editing remote files over SFTP

---

## Core Capabilities

1. **SSH Connection Manager & PAM/Bastion Support**
   - Full CRUD, duplication, favorites, color tags, recent connection history, and **optional username** (supports jump/bastion/PAM targets such as `jump[admin@10.0.0.10]@bastion.example.com` with `keyboard-interactive` and `none` auth fallback).
   - **Nested Server Folders**: Create multi-level folder hierarchies, **collapse/expand** individual folders or all folders at once, and **drag-and-drop** to reorder servers, move servers between folders, or nest folders.
   - **Resizable & Collapsible Sidebar**: Drag the sidebar right edge (`210px`–`560px`) to view full hostnames/IPs, or collapse the entire sidebar (`Ctrl+B` or top-left toggle) for maximum terminal space, plus rich **hover tooltips** on server cards.
   - Supports **Password**, **OpenSSH Private Key** (`Ed25519`, `RSA-SHA2-512`, `ECDSA`, with optional passphrase), and **SSH Agent** (`\\.\pipe\openssh-ssh-agent`, Pageant on Windows, `SSH_AUTH_SOCK` on Linux/macOS).
   - Strict SSH Host Key verification (`known_hosts`) with interactive Trust-On-First-Use (TOFU) prompt and high-severity Man-in-the-Middle warning if a server's host key changes.
   - Clean connection lifecycle: closing tabs, panes, or tunnels automatically disconnects unused SSH sessions, updates online indicators, and pauses background telemetry.

2. **Multi-Tab & Split-Pane Terminal (`xterm.js`)**
   - Independent terminal tabs and arbitrary horizontal/vertical resizable splits, plus **1, 2, 4, and 8-pane** layout presets.
   - **Drag-and-Drop Live Tabs**: Drag any open terminal tab from the top bar directly onto an empty pane or an existing pane to merge live SSH sessions into a split layout without reconnecting.
   - **Scrollback-Safe Fullscreen Mode**: Toggling Fullscreen (`Maximize` / `Esc`) preserves all terminal scrollback buffers (10,000 lines) and automatically refits `xterm.js` PTY dimensions (`window_change`).
   - Live terminal color themes (`Obsidian Pro`, `Tokyo Night`, `Dracula`, `Nord Polar`, `Phosphor Matrix`), customizable font family/size, inline search, copy/paste, and buffer clear.

3. **Broadcast Input Mode**
   - Explicitly toggled multi-server keyboard broadcasting (`Ctrl+Shift+B`) across all connected panes or user-selected target panes.
   - Prominent visual warning banner and amber pane rings on targeted terminals.
   - **Destructive Command Safety Guard** intercepts dangerous commands (`rm -rf`, `mkfs`, `dd of=/dev/...`, `reboot`/`shutdown`, `systemctl stop sshd`, firewall flushes, etc.) before sending `Enter` across target servers.

4. **SSH Port Forwarding Manager**
   - Graphical configuration and runtime control for:
     - **Local Port Forwarding (`-L`)**
     - **Remote Port Forwarding (`-R`)**
     - **Dynamic Port Forwarding / RFC 1928 SOCKS5 Proxy (`-D`)**
   - Stopping a tunnel immediately drops the listener **and** terminates all active keep-alive TCP/SOCKS5 streams via `tokio::sync::watch`.
   - Local port conflict detection, live connection & byte counters, and optional auto-start upon SSH connection.

5. **Integrated Dual-Pane SFTP File Manager**
   - Left pane: Local PC filesystem. Right pane: Remote server SFTP subsystem (`russh-sftp`).
   - **Cross-Pane Drag-and-Drop**: Drag files directly between Local and Remote panes (or onto target folders) for instant upload/download.
   - Chunked asynchronous streaming with real-time progress queue, concurrent transfers, mid-transfer cancellation, directory creation, rename/move, recursive delete, `chmod`, and `chown`.

6. **Built-in Remote Text Editor (`Monaco Editor`)**
   - Bundled locally for 100% offline operation (no CDN dependency).
   - Open multiple remote files directly from SFTP into editor tabs with syntax highlighting, Find & Replace, `LF`/`CRLF` preservation, concurrent remote modification (`mtime`) detection, and automatic `.mrixterm.bak` backup creation before overwriting remote files.

7. **Agentless Server Monitoring & Command Snippets**
   - Lightweight background polling over an isolated SSH `exec` channel (never blocks interactive terminal shells; automatically pauses when no SSH session is active) reporting CPU %, RAM, Root Disk, Network RX/TX throughput, Load Average, and Uptime.
   - Categorized, searchable Command Snippets with active-pane or broadcast execution and destructive confirmation flags.

---

## Architecture

```text
mrixterm/
├── img/                          # Application screenshots
├── src/                          # React + TypeScript Frontend
│   ├── components/
│   │   ├── TopNav.tsx            # Sidebar toggle, draggable workspace tabs, 1/2/4/8 split presets, Broadcast banner
│   │   ├── Sidebar.tsx           # Resizable/collapsible drawer, nested folders, drag-and-drop ordering, hover tooltips
│   │   ├── SplitPaneContainer.tsx# Scrollback-preserving recursive split-pane layout engine
│   │   ├── TerminalPane.tsx      # xterm.js emulator, PTY resize observer, drop-target & broadcast safety interceptor
│   │   ├── SftpManagerView.tsx   # Dual-pane local + SFTP browser, drag-and-drop & transfer queue
│   │   ├── RemoteEditorView.tsx  # Offline-bundled Monaco Editor with direct SFTP save
│   │   ├── TunnelManagerView.tsx # Local (-L), Remote (-R), and Dynamic SOCKS5 (-D) GUI
│   │   ├── MonitoringBar.tsx     # Bottom expandable CPU/RAM/Disk/Net/Load/Uptime telemetry bar
│   │   └── Modals.tsx            # Profile editor (optional username), Host Key verification, Destructive guard, Toasts
│   ├── lib/
│   │   ├── layoutTree.ts         # Pure functional split-pane tree operations
│   │   ├── broadcastSafety.ts    # Destructive command detector
│   │   ├── dragState.ts          # Cross-component workspace & sidebar drag-and-drop state
│   │   ├── ptyBus.ts             # Zero-React-render binary Uint8Array pub-sub + 256 KiB replay buffer
│   │   ├── tauri.ts              # Typed Tauri 2 IPC invoke & event bridge
│   │   ├── themes.ts             # Terminal color theme presets
│   │   └── format.ts             # Human-readable bytes, rates, permissions, language inference
│   └── store/
│       └── useAppStore.ts        # Decoupled Zustand application state & connection lifecycle cleanup
└── src-tauri/                    # Tauri 2 + Rust Async Backend (Tokio)
    └── src/
        ├── ssh.rs                # russh client, password/key/agent/keyboard-interactive auth, PAM host/user resolver, known_hosts
        ├── pty.rs                # Independent async PTY channels & window resize propagation
        ├── broadcast.rs          # Multi-PTY fan-out input orchestrator
        ├── sftp.rs               # russh-sftp operations, streaming transfers, remote text editor I/O
        ├── tunnel.rs             # Local (-L), Remote (-R), and pure-Rust SOCKS5 (-D) with watch-based instant shutdown
        ├── monitor.rs            # Non-blocking Linux /proc & df telemetry parser with delta rates
        ├── credentials.rs        # OS secure credential storage (Windows Credential Manager via keyring)
        ├── db.rs                 # SQLite persistence (rusqlite bundled, WAL mode, nested folders, zero plaintext secrets)
        ├── commands.rs           # Tauri IPC command handlers
        ├── models.rs             # Shared domain models
        └── error.rs              # Typed error definitions
```

### Security Model
- **Zero Plaintext Secrets in SQLite**: SQLite (`mrixterm.sqlite3` in the OS AppData directory) stores server metadata, nested folders, tunnels, snippets, known host public keys, and workspace layouts only. Passwords and private key passphrases are stored exclusively in the operating system's native credential vault (**Windows Credential Manager** on Windows) via the `keyring` crate.
- **Strict Host Key Verification**: `check_server_key` validates the remote server's public key against `known_hosts` before authentication proceeds. Unknown keys pause the handshake for user confirmation; changed keys display a high-severity warning with both previous and new SHA256 fingerprints.

---

## Prerequisites & Local Setup (Windows)

### Required Toolchain
1. **Node.js** `v20+` and **npm**
2. **Rust** (`rustup`, `cargo`, `rustc` targeting `x86_64-pc-windows-msvc`)
3. **Visual Studio 2022 Build Tools** with the **Desktop development with C++** (`Microsoft.VisualStudio.Workload.VCTools`) workload
4. **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 10/11)

### Install Dependencies
```powershell
npm install
```

### Run Unit Tests
```powershell
# Frontend unit tests (Vitest)
npm test

# Backend Rust unit tests (SQLite, PAM target resolver, Linux telemetry parser)
cargo test --manifest-path src-tauri/Cargo.toml
```

### Development Mode
```powershell
# Auto-loads Visual Studio C++ BuildTools + Cargo PATH:
.\dev.ps1
```

### Production Build & Windows Installer
```powershell
# Recommended: embeds frontend dist/ into mrixterm.exe and packages .exe (NSIS) + .msi (WiX)
npx tauri build
```
Compiled binaries and Windows installers (`.exe` / `.msi`) are output under `src-tauri/target/release/` and `src-tauri/target/release/bundle/`.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + B` | Collapse / Expand Left Sidebar |
| `Ctrl + T` | Open new Terminal tab |
| `Ctrl + Shift + B` | Toggle global Broadcast Input Mode |
| `Ctrl + Shift + N` | Create new SSH Server Profile |
| `Ctrl + Shift + E` | Open Dual-Pane SFTP File Manager |
| `Ctrl + S` | Save active remote file in Monaco Editor |
| `Esc` | Exit Fullscreen Terminal Pane mode |
