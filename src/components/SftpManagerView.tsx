import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CornerLeftUp,
  Edit3,
  File as FileIcon,
  FileCode2,
  Folder,
  FolderPlus,
  RefreshCw,
  Shield,
  Trash2,
  UserCheck,
  XCircle,
} from "lucide-react";
import { createNodeId } from "../lib/layoutTree";
import {
  formatBytes,
  formatOctalPerm,
  formatUnixPerm,
} from "../lib/format";
import { api, isTauriRuntime } from "../lib/tauri";
import { useAppStore } from "../store/useAppStore";
import type { FileEntry } from "../types";

interface SftpManagerViewProps {
  initialConnectionId?: string | null;
}

export const SftpManagerView: React.FC<SftpManagerViewProps> = ({
  initialConnectionId,
}) => {
  const sessions = useAppStore((s) => s.sessions);
  const profiles = useAppStore((s) => s.profiles);
  const transfers = useAppStore((s) => s.transfers);
  const openRemoteFileInEditor = useAppStore((s) => s.openRemoteFileInEditor);
  const refreshAllData = useAppStore((s) => s.refreshAllData);
  const addToast = useAppStore((s) => s.addToast);

  const sessionList = Object.values(sessions);
  const [connectionId, setConnectionId] = useState<string>(
    initialConnectionId ?? sessionList[0]?.connectionId ?? ""
  );
  const [connectProfileId, setConnectProfileId] = useState<string>(
    profiles[0]?.id ?? ""
  );

  // Local pane state
  const [localPath, setLocalPath] = useState<string>("");
  const [localInput, setLocalInput] = useState<string>("");
  const [localEntries, setLocalEntries] = useState<FileEntry[]>([]);
  const [selectedLocal, setSelectedLocal] = useState<string | null>(null);
  const [loadingLocal, setLoadingLocal] = useState(false);

  // Remote pane state
  const [remotePath, setRemotePath] = useState<string>("");
  const [remoteInput, setRemoteInput] = useState<string>("");
  const [remoteEntries, setRemoteEntries] = useState<FileEntry[]>([]);
  const [selectedRemote, setSelectedRemote] = useState<string | null>(null);
  const [loadingRemote, setLoadingRemote] = useState(false);

  // Drag & Drop state (React ref + text/plain for reliable WebView2 cross-pane transfers)
  const dragItemRef = useRef<{ side: "local" | "remote"; entry: FileEntry } | null>(null);
  const [dragOverSide, setDragOverSide] = useState<"local" | "remote" | null>(null);

  // Modals for chmod / chown
  const [chmodTarget, setChmodTarget] = useState<{
    entry: FileEntry;
    octal: string;
  } | null>(null);
  const [chownTarget, setChownTarget] = useState<{
    entry: FileEntry;
    uid: string;
    gid: string;
  } | null>(null);

  const loadLocal = useCallback(
    async (targetPath: string) => {
      if (!isTauriRuntime() || !targetPath) return;
      setLoadingLocal(true);
      try {
        const list = await api.listLocalDir(targetPath);
        setLocalEntries(list);
        setLocalPath(targetPath);
        setLocalInput(targetPath);
        setSelectedLocal(null);
      } catch (err) {
        addToast({
          kind: "error",
          title: "Local directory error",
          message: String(err),
        });
      } finally {
        setLoadingLocal(false);
      }
    },
    [addToast]
  );

  const loadRemote = useCallback(
    async (connId: string, targetPath: string) => {
      if (!isTauriRuntime() || !connId || !targetPath) return;
      setLoadingRemote(true);
      try {
        const list = await api.listRemoteDir(connId, targetPath);
        setRemoteEntries(list);
        setRemotePath(targetPath);
        setRemoteInput(targetPath);
        setSelectedRemote(null);
      } catch (err) {
        addToast({
          kind: "error",
          title: "Remote SFTP directory error",
          message: String(err),
        });
      } finally {
        setLoadingRemote(false);
      }
    },
    [addToast]
  );

  // Initialize local home directory
  useEffect(() => {
    if (!isTauriRuntime()) return;
    void api.getLocalHomeDir().then((home) => {
      void loadLocal(home);
    });
  }, [loadLocal]);

  // Initialize remote home directory when connection changes
  useEffect(() => {
    if (!isTauriRuntime() || !connectionId) {
      setRemoteEntries([]);
      return;
    }
    void api
      .getRemoteHomeDir(connectionId)
      .then((home) => loadRemote(connectionId, home))
      .catch((err) => {
        addToast({
          kind: "error",
          title: "SFTP Initialization Error",
          message: String(err),
        });
      });
  }, [connectionId, loadRemote, addToast]);

  const navigateLocalUp = () => {
    if (!localPath) return;
    const normalized = localPath.replace(/[\\/]+$/, "");
    const idx = Math.max(normalized.lastIndexOf("\\"), normalized.lastIndexOf("/"));
    if (idx <= 0) return;
    let parent = normalized.slice(0, idx);
    if (/^[A-Za-z]:$/.test(parent)) parent += "\\";
    void loadLocal(parent);
  };

  const navigateRemoteUp = () => {
    if (!remotePath || remotePath === "/") return;
    const normalized = remotePath.replace(/\/+$/, "");
    const idx = normalized.lastIndexOf("/");
    const parent = idx <= 0 ? "/" : normalized.slice(0, idx);
    void loadRemote(connectionId, parent);
  };

  const joinLocalPath = (dir: string, name: string) => {
    const sep = dir.includes("\\") ? "\\" : "/";
    return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
  };

  const joinRemotePath = (dir: string, name: string) => {
    return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
  };

  const triggerUpload = async (entry: FileEntry, targetRemoteDir?: string) => {
    const destDir = targetRemoteDir ?? remotePath;
    if (!connectionId || !destDir) return;
    if (entry.isDir) {
      addToast({
        kind: "info",
        title: "Select individual file",
        message: "Open the folder to upload files or create matching remote folder.",
      });
      return;
    }
    const transferId = createNodeId("xfer");
    const dest = joinRemotePath(destDir, entry.name);
    try {
      await api.uploadFile(transferId, connectionId, entry.path, dest);
      await loadRemote(connectionId, remotePath);
    } catch (err) {
      if (!String(err).includes("cancelled")) {
        addToast({
          kind: "error",
          title: `Upload failed (${entry.name})`,
          message: String(err),
        });
      }
    }
  };

  const triggerDownload = async (entry: FileEntry, targetLocalDir?: string) => {
    const destDir = targetLocalDir ?? localPath;
    if (!connectionId || !destDir) return;
    if (entry.isDir) {
      addToast({
        kind: "info",
        title: "Select individual file",
        message: "Open the folder to download files.",
      });
      return;
    }
    const transferId = createNodeId("xfer");
    const dest = joinLocalPath(destDir, entry.name);
    try {
      await api.downloadFile(transferId, connectionId, entry.path, dest);
      await loadLocal(localPath);
    } catch (err) {
      if (!String(err).includes("cancelled")) {
        addToast({
          kind: "error",
          title: `Download failed (${entry.name})`,
          message: String(err),
        });
      }
    }
  };

  const activeSession = connectionId ? sessions[connectionId] : null;
  const transferList = Object.values(transfers).reverse();

  return (
    <div className="flex flex-col w-full h-full bg-obsidian-950 text-xs select-none overflow-hidden">
      {/* Top SFTP Connection Selector Bar (responsive wrap so title & Connect button never clip) */}
      <div className="flex flex-wrap items-center justify-between px-4 py-2 bg-obsidian-900 border-b border-slate-800 shrink-0 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-bold text-slate-200 whitespace-nowrap shrink-0">
            SFTP Dual-Pane Manager
          </span>
          <select
            value={connectionId}
            onChange={(e) => setConnectionId(e.target.value)}
            className="px-2.5 py-1 rounded-md bg-obsidian-950 border border-slate-800 text-slate-100 max-w-[230px] truncate"
          >
            <option value="">-- Active SSH Session --</option>
            {sessionList.map((s) => (
              <option key={s.connectionId} value={s.connectionId}>
                {s.profileName} ({s.username ? `${s.username}@` : ""}{s.hostname}:{s.port})
              </option>
            ))}
          </select>
        </div>

        {/* Quick connect directly from saved profile if not yet connected */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={connectProfileId}
            onChange={(e) => setConnectProfileId(e.target.value)}
            className="px-2.5 py-1 rounded-md bg-obsidian-950 border border-slate-800 text-slate-300 max-w-[210px] truncate"
          >
            <option value="">Quick Connect Profile...</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.hostname})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!connectProfileId}
            onClick={async () => {
              if (!connectProfileId) return;
              try {
                const s = await api.connectSsh(connectProfileId);
                await refreshAllData();
                setConnectionId(s.connectionId);
              } catch (err) {
                addToast({
                  kind: "error",
                  title: "SSH Connect Failed",
                  message: String(err),
                });
              }
            }}
            className="px-3 py-1 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-semibold whitespace-nowrap shrink-0"
          >
            Connect SFTP
          </button>
        </div>
      </div>

      {/* Dual Pane Split Grid */}
      <div className="flex-1 grid grid-cols-2 divide-x divide-slate-800 min-h-0 overflow-hidden">
        {/* LEFT PANE: LOCAL FILESYSTEM */}
        <div
          className={`relative flex flex-col min-h-0 overflow-hidden transition ${
            dragOverSide === "local" ? "ring-2 ring-inset ring-emerald-400 bg-emerald-950/15" : ""
          }`}
          onDragOver={(e) => {
            if (dragItemRef.current?.side === "remote") {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              if (dragOverSide !== "local") setDragOverSide("local");
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              if (dragOverSide === "local") setDragOverSide(null);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverSide(null);
            const dragged = dragItemRef.current;
            dragItemRef.current = null;
            if (dragged?.side === "remote") {
              void triggerDownload(dragged.entry);
            }
          }}
        >
          <div className="flex items-center justify-between px-3 py-2 bg-obsidian-900/70 border-b border-slate-800 gap-2">
            <span className="font-semibold text-slate-300 shrink-0">Local PC</span>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadLocal(localInput);
              }}
              className="flex-1 flex gap-1"
            >
              <input
                type="text"
                value={localInput}
                onChange={(e) => setLocalInput(e.target.value)}
                className="w-full px-2 py-1 rounded bg-obsidian-950 border border-slate-800 font-mono text-[11px] text-slate-200"
              />
            </form>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={navigateLocalUp}
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
                title="Parent directory"
              >
                <CornerLeftUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void loadLocal(localPath)}
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
                title="Refresh"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingLocal ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={async () => {
                  const name = window.prompt("New local folder name:");
                  if (!name) return;
                  await api.createLocalDir(joinLocalPath(localPath, name));
                  await loadLocal(localPath);
                }}
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
                title="Create directory"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-obsidian-900 text-[11px] text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5 px-3 font-medium">Name</th>
                  <th className="py-1.5 px-2 font-medium w-24 text-right">Size</th>
                  <th className="py-1.5 px-2 font-medium w-36">Modified</th>
                  <th className="py-1.5 px-2 font-medium w-24 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/80">
                {localEntries.map((item) => {
                  const selected = selectedLocal === item.path;
                  return (
                    <tr
                      key={item.path}
                      draggable={!item.isDir}
                      onDragStart={(e) => {
                        dragItemRef.current = { side: "local", entry: item };
                        e.dataTransfer.setData("text/plain", item.path);
                        e.dataTransfer.effectAllowed = "copy";
                      }}
                      onDragEnd={() => {
                        dragItemRef.current = null;
                        setDragOverSide(null);
                      }}
                      onDragOver={(e) => {
                        if (item.isDir && dragItemRef.current?.side === "remote") {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }}
                      onDrop={(e) => {
                        if (item.isDir && dragItemRef.current?.side === "remote") {
                          e.preventDefault();
                          e.stopPropagation();
                          setDragOverSide(null);
                          const dragged = dragItemRef.current;
                          dragItemRef.current = null;
                          void triggerDownload(dragged.entry, item.path);
                        }
                      }}
                      onClick={() => setSelectedLocal(item.path)}
                      onDoubleClick={() => {
                        if (item.isDir) {
                          void loadLocal(item.path);
                        } else if (connectionId) {
                          void triggerUpload(item);
                        }
                      }}
                      className={`cursor-pointer transition ${
                        selected ? "bg-sky-500/15 text-sky-100" : "hover:bg-obsidian-900/70"
                      }`}
                    >
                      <td className="py-1.5 px-3 flex items-center gap-2 truncate max-w-[260px]">
                        {item.isDir ? (
                          <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <FileIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate">{item.name}</span>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono text-[11px] text-slate-400">
                        {item.isDir ? "<DIR>" : formatBytes(item.size)}
                      </td>
                      <td className="py-1.5 px-2 text-[11px] text-slate-500">
                        {item.modifiedAt
                          ? new Date(item.modifiedAt * 1000).toLocaleString()
                          : "—"}
                      </td>
                      <td className="py-1.5 px-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          {!item.isDir && connectionId && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void triggerUpload(item);
                              }}
                              className="p-1 rounded hover:bg-sky-500/20 text-sky-400"
                              title="Upload to Remote"
                            >
                              <ArrowUpFromLine className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              const nextName = window.prompt("Rename to:", item.name);
                              if (!nextName || nextName === item.name) return;
                              await api.renameLocalItem(
                                item.path,
                                joinLocalPath(localPath, nextName)
                              );
                              await loadLocal(localPath);
                            }}
                            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200"
                            title="Rename"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (!window.confirm(`Delete local "${item.name}"?`)) return;
                              await api.deleteLocalItem(item.path);
                              await loadLocal(localPath);
                            }}
                            className="p-1 rounded hover:bg-rose-950 text-slate-400 hover:text-rose-400"
                            title="Delete"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* RIGHT PANE: REMOTE SFTP FILESYSTEM */}
        <div
          className={`relative flex flex-col min-h-0 overflow-hidden transition ${
            dragOverSide === "remote" ? "ring-2 ring-inset ring-sky-400 bg-sky-950/15" : ""
          }`}
          onDragOver={(e) => {
            if (dragItemRef.current?.side === "local" && connectionId) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              if (dragOverSide !== "remote") setDragOverSide("remote");
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              if (dragOverSide === "remote") setDragOverSide(null);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverSide(null);
            const dragged = dragItemRef.current;
            dragItemRef.current = null;
            if (dragged?.side === "local" && connectionId) {
              void triggerUpload(dragged.entry);
            }
          }}
        >
          <div className="flex items-center justify-between px-3 py-2 bg-obsidian-900/70 border-b border-slate-800 gap-2">
            <span className="font-semibold text-sky-300 shrink-0">
              {activeSession ? activeSession.profileName : "Remote SFTP"}
            </span>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (connectionId) void loadRemote(connectionId, remoteInput);
              }}
              className="flex-1 flex gap-1"
            >
              <input
                type="text"
                disabled={!connectionId}
                value={remoteInput}
                onChange={(e) => setRemoteInput(e.target.value)}
                placeholder="/home/user"
                className="w-full px-2 py-1 rounded bg-obsidian-950 border border-slate-800 font-mono text-[11px] text-slate-200 disabled:opacity-40"
              />
            </form>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={!connectionId}
                onClick={navigateRemoteUp}
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-40"
                title="Parent directory"
              >
                <CornerLeftUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!connectionId}
                onClick={() => void loadRemote(connectionId, remotePath)}
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-40"
                title="Refresh"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRemote ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                disabled={!connectionId}
                onClick={async () => {
                  const name = window.prompt("New remote folder name:");
                  if (!name || !connectionId) return;
                  await api.createRemoteDir(
                    connectionId,
                    joinRemotePath(remotePath, name)
                  );
                  await loadRemote(connectionId, remotePath);
                }}
                className="p-1.5 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-40"
                title="Create remote directory"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {!connectionId ? (
            <div className="flex-1 flex items-center justify-center text-slate-500 p-6 text-center">
              Select an active SSH connection or use Quick Connect above to browse
              remote files via SFTP.
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-obsidian-900 text-[11px] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-1.5 px-3 font-medium">Name</th>
                    <th className="py-1.5 px-2 font-medium w-20 text-right">Size</th>
                    <th className="py-1.5 px-2 font-medium w-24">Perms</th>
                    <th className="py-1.5 px-2 font-medium w-36 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/80">
                  {remoteEntries.map((item) => {
                    const selected = selectedRemote === item.path;
                    return (
                      <tr
                        key={item.path}
                        draggable={!item.isDir}
                        onDragStart={(e) => {
                          dragItemRef.current = { side: "remote", entry: item };
                          e.dataTransfer.setData("text/plain", item.path);
                          e.dataTransfer.effectAllowed = "copy";
                        }}
                        onDragEnd={() => {
                          dragItemRef.current = null;
                          setDragOverSide(null);
                        }}
                        onDragOver={(e) => {
                          if (item.isDir && dragItemRef.current?.side === "local" && connectionId) {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        onDrop={(e) => {
                          if (item.isDir && dragItemRef.current?.side === "local" && connectionId) {
                            e.preventDefault();
                            e.stopPropagation();
                            setDragOverSide(null);
                            const dragged = dragItemRef.current;
                            dragItemRef.current = null;
                            void triggerUpload(dragged.entry, item.path);
                          }
                        }}
                        onClick={() => setSelectedRemote(item.path)}
                        onDoubleClick={() => {
                          if (item.isDir) {
                            void loadRemote(connectionId, item.path);
                          } else if (activeSession) {
                            void openRemoteFileInEditor(
                              connectionId,
                              activeSession.profileName,
                              item.path
                            );
                          }
                        }}
                        className={`cursor-pointer transition ${
                          selected
                            ? "bg-sky-500/15 text-sky-100"
                            : "hover:bg-obsidian-900/70"
                        }`}
                      >
                        <td className="py-1.5 px-3 flex items-center gap-2 truncate max-w-[240px]">
                          {item.isDir ? (
                            <Folder className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          ) : (
                            <FileIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span className="truncate">{item.name}</span>
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono text-[11px] text-slate-400">
                          {item.isDir ? "<DIR>" : formatBytes(item.size)}
                        </td>
                        <td className="py-1.5 px-2 font-mono text-[11px] text-slate-500">
                          {formatUnixPerm(item.permissions, item.isDir)}
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          <div className="inline-flex items-center gap-0.5">
                            {!item.isDir && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void openRemoteFileInEditor(
                                      connectionId,
                                      activeSession?.profileName ?? "Remote",
                                      item.path
                                    );
                                  }}
                                  className="p-1 rounded hover:bg-violet-500/20 text-violet-400"
                                  title="Edit directly in Monaco Editor"
                                >
                                  <FileCode2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void triggerDownload(item);
                                  }}
                                  className="p-1 rounded hover:bg-emerald-500/20 text-emerald-400"
                                  title="Download to Local"
                                >
                                  <ArrowDownToLine className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setChmodTarget({
                                  entry: item,
                                  octal: formatOctalPerm(item.permissions).slice(1),
                                });
                              }}
                              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-amber-300"
                              title="Permissions (chmod)"
                            >
                              <Shield className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setChownTarget({
                                  entry: item,
                                  uid: String(item.uid ?? 0),
                                  gid: String(item.gid ?? 0),
                                });
                              }}
                              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-sky-300"
                              title="Ownership (chown)"
                            >
                              <UserCheck className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                const targetPath = window.prompt(
                                  "Rename / Move remote path to:",
                                  item.path
                                );
                                if (!targetPath || targetPath === item.path) return;
                                await api.renameRemoteItem(
                                  connectionId,
                                  item.path,
                                  targetPath
                                );
                                await loadRemote(connectionId, remotePath);
                              }}
                              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100"
                              title="Rename / Move"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (!window.confirm(`Delete remote "${item.name}"?`)) return;
                                await api.deleteRemoteItem(
                                  connectionId,
                                  item.path,
                                  item.isDir
                                );
                                await loadRemote(connectionId, remotePath);
                              }}
                              className="p-1 rounded hover:bg-rose-950 text-slate-400 hover:text-rose-400"
                              title="Delete remote"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Transfer Queue Panel */}
      {transferList.length > 0 && (
        <div className="h-32 bg-obsidian-900 border-t border-slate-800 flex flex-col shrink-0">
          <div className="flex items-center justify-between px-3 py-1 border-b border-slate-800/80 text-[11px] font-semibold text-slate-300">
            <span>File Transfer Queue ({transferList.length})</span>
            <span className="text-slate-500">
              Drag & drop files between panes or click Upload/Download icons
            </span>
          </div>
          <div className="flex-1 overflow-y-auto px-3 py-1.5 space-y-1.5">
            {transferList.map((tr) => {
              const pct =
                tr.totalBytes > 0
                  ? Math.min(100, Math.round((tr.bytesTransferred / tr.totalBytes) * 100))
                  : tr.status === "completed"
                  ? 100
                  : 0;

              return (
                <div
                  key={tr.transferId}
                  className="flex items-center gap-3 p-1.5 rounded bg-obsidian-950 border border-slate-800/90"
                >
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                      tr.direction === "upload"
                        ? "bg-sky-500/20 text-sky-300"
                        : "bg-emerald-500/20 text-emerald-300"
                    }`}
                  >
                    {tr.direction}
                  </span>
                  <span className="font-medium text-slate-200 truncate w-44">
                    {tr.fileName}
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      style={{ width: `${pct}%` }}
                      className={`h-full transition-all ${
                        tr.status === "error"
                          ? "bg-rose-500"
                          : tr.status === "cancelled"
                          ? "bg-amber-500"
                          : tr.status === "completed"
                          ? "bg-emerald-400"
                          : "bg-sky-400"
                      }`}
                    />
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 w-36 text-right">
                    {formatBytes(tr.bytesTransferred)} / {formatBytes(tr.totalBytes)} ({pct}%)
                  </span>
                  <span className="text-[11px] w-20 text-right capitalize text-slate-300">
                    {tr.status}
                  </span>
                  {tr.status === "transferring" && (
                    <button
                      type="button"
                      onClick={() => void api.cancelTransfer(tr.transferId)}
                      className="text-rose-400 hover:text-rose-300"
                      title="Cancel ongoing transfer"
                    >
                      <XCircle className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Chmod Modal */}
      {chmodTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const parsed = parseInt(chmodTarget.octal, 8);
              if (Number.isNaN(parsed)) return;
              try {
                await api.chmodRemoteItem(
                  connectionId,
                  chmodTarget.entry.path,
                  parsed
                );
                setChmodTarget(null);
                await loadRemote(connectionId, remotePath);
              } catch (err) {
                addToast({
                  kind: "error",
                  title: "chmod failed",
                  message: String(err),
                });
              }
            }}
            className="w-80 bg-obsidian-900 border border-slate-700 rounded-xl p-4 space-y-3"
          >
            <div className="font-bold text-slate-100">
              Permissions (chmod): {chmodTarget.entry.name}
            </div>
            <label className="block text-slate-400">
              Octal Mode (e.g. 755, 644, 600)
              <input
                type="text"
                required
                pattern="[0-7]{3,4}"
                value={chmodTarget.octal}
                onChange={(e) =>
                  setChmodTarget({ ...chmodTarget, octal: e.target.value })
                }
                className="mt-1 w-full px-3 py-1.5 rounded bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setChmodTarget(null)}
                className="px-3 py-1.5 rounded bg-slate-800 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-sky-500 text-slate-950 font-bold"
              >
                Apply chmod
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Chown Modal */}
      {chownTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.chownRemoteItem(
                  connectionId,
                  chownTarget.entry.path,
                  Number(chownTarget.uid),
                  Number(chownTarget.gid)
                );
                setChownTarget(null);
                await loadRemote(connectionId, remotePath);
              } catch (err) {
                addToast({
                  kind: "error",
                  title: "chown failed (permission denied or invalid UID/GID)",
                  message: String(err),
                });
              }
            }}
            className="w-80 bg-obsidian-900 border border-slate-700 rounded-xl p-4 space-y-3"
          >
            <div className="font-bold text-slate-100">
              Ownership (chown): {chownTarget.entry.name}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-slate-400">
                UID
                <input
                  type="number"
                  min={0}
                  required
                  value={chownTarget.uid}
                  onChange={(e) =>
                    setChownTarget({ ...chownTarget, uid: e.target.value })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                />
              </label>
              <label className="block text-slate-400">
                GID
                <input
                  type="number"
                  min={0}
                  required
                  value={chownTarget.gid}
                  onChange={(e) =>
                    setChownTarget({ ...chownTarget, gid: e.target.value })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setChownTarget(null)}
                className="px-3 py-1.5 rounded bg-slate-800 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-sky-500 text-slate-950 font-bold"
              >
                Apply chown
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
