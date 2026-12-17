import React, { useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Edit3,
  Folder,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Layers,
  Network,
  Play,
  Plus,
  Radio,
  Save,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import { setWorkspaceDrag } from "../lib/dragState";
import { api } from "../lib/tauri";
import { TERMINAL_THEMES } from "../lib/themes";
import { useAppStore } from "../store/useAppStore";
import type {
  CommandSnippet,
  CommandSnippetInput,
  ServerGroup,
  ServerProfile,
  SidebarSection,
} from "../types";

type DragPayload =
  | { kind: "profile"; id: string }
  | { kind: "group"; id: string };

const COLLAPSED_KEY = "mrixterm:collapsedFolders";
const SIDEBAR_WIDTH_KEY = "mrixterm:sidebarWidth";

function loadSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    const parsed = raw ? Number(raw) : 288;
    if (!Number.isNaN(parsed) && parsed >= 210 && parsed <= 560) return parsed;
  } catch {
    // ignore
  }
  return 288;
}

function loadCollapsedFolders(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export const Sidebar: React.FC = () => {
  const sidebarSection = useAppStore((s) => s.sidebarSection);
  const profiles = useAppStore((s) => s.profiles);
  const groups = useAppStore((s) => s.groups);
  const history = useAppStore((s) => s.history);
  const knownHosts = useAppStore((s) => s.knownHosts);
  const snippets = useAppStore((s) => s.snippets);
  const workspaces = useAppStore((s) => s.workspaces);
  const sessions = useAppStore((s) => s.sessions);
  const tunnelStatuses = useAppStore((s) => s.tunnelStatuses);
  const preferences = useAppStore((s) => s.preferences);
  const broadcastEnabled = useAppStore((s) => s.broadcastEnabled);

  const setSidebarSection = useAppStore((s) => s.setSidebarSection);
  const updatePreferences = useAppStore((s) => s.updatePreferences);
  const openProfileModal = useAppStore((s) => s.openProfileModal);
  const openAndConnectProfile = useAppStore((s) => s.openAndConnectProfile);
  const openSftpTab = useAppStore((s) => s.openSftpTab);
  const openTunnelsTab = useAppStore((s) => s.openTunnelsTab);
  const refreshAllData = useAppStore((s) => s.refreshAllData);
  const executeSnippetOrCommand = useAppStore((s) => s.executeSnippetOrCommand);
  const saveCurrentWorkspace = useAppStore((s) => s.saveCurrentWorkspace);
  const restoreWorkspace = useAppStore((s) => s.restoreWorkspace);
  const addToast = useAppStore((s) => s.addToast);

  const [serverSearch, setServerSearch] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [subfolderParentId, setSubfolderParentId] = useState<string | null>(null);
  const [subfolderName, setSubfolderName] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>(
    loadCollapsedFolders
  );
  const [workspaceName, setWorkspaceName] = useState("");
  const [snippetSearch, setSnippetSearch] = useState("");
  const [snippetForm, setSnippetForm] = useState<CommandSnippetInput | null>(null);
  const [drawerWidth, setDrawerWidth] = useState<number>(loadSidebarWidth);
  const [hoveredServer, setHoveredServer] = useState<{
    profile: ServerProfile;
    isOnline: boolean;
    top: number;
    left: number;
  } | null>(null);

  // Drag & drop state for folders and servers
  const dragRef = useRef<DragPayload | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const activeTunnelCount = Object.values(tunnelStatuses).filter(
    (t) => t.status === "active"
  ).length;

  const connectedProfileIds = new Set(
    Object.values(sessions).map((s) => s.profileId)
  );

  const toggleFolder = (folderId: string) => {
    setCollapsedFolders((prev) => {
      const next = { ...prev, [folderId]: !prev[folderId] };
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const setAllFoldersCollapsed = (collapsed: boolean) => {
    const next: Record<string, boolean> = {};
    for (const g of groups) {
      next[g.id] = collapsed;
    }
    setCollapsedFolders(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const isGroupDescendant = (candidateId: string, ancestorId: string): boolean => {
    let curr = groups.find((g) => g.id === candidateId);
    let guard = 0;
    while (curr && curr.parentId && guard < 32) {
      if (curr.parentId === ancestorId) return true;
      curr = groups.find((g) => g.id === curr!.parentId);
      guard += 1;
    }
    return false;
  };

  const countGroupServersRecursive = (groupId: string): number => {
    let count = profiles.filter((p) => p.groupId === groupId).length;
    for (const child of groups.filter((g) => g.parentId === groupId)) {
      count += countGroupServersRecursive(child.id);
    }
    return count;
  };

  const handleDropProfileOnProfile = async (
    draggedId: string,
    targetProfile: ServerProfile
  ) => {
    if (draggedId === targetProfile.id) return;
    const targetGroupId = targetProfile.groupId ?? null;
    const siblings = profiles
      .filter((p) => (p.groupId ?? null) === targetGroupId && p.id !== draggedId)
      .map((p) => p.id);
    const targetIdx = siblings.indexOf(targetProfile.id);
    const insertAt = targetIdx === -1 ? siblings.length : targetIdx;
    siblings.splice(insertAt, 0, draggedId);
    await api.reorderProfiles(siblings, targetGroupId);
    await refreshAllData();
  };

  const handleDropProfileOnGroup = async (
    draggedId: string,
    targetGroupId: string | null
  ) => {
    const siblings = profiles
      .filter((p) => (p.groupId ?? null) === targetGroupId && p.id !== draggedId)
      .map((p) => p.id);
    siblings.push(draggedId);
    await api.reorderProfiles(siblings, targetGroupId);
    if (targetGroupId && collapsedFolders[targetGroupId]) {
      toggleFolder(targetGroupId);
    }
    await refreshAllData();
  };

  const handleDropGroupOnGroup = async (
    draggedGroupId: string,
    targetGroup: ServerGroup,
    mode: "before" | "inside"
  ) => {
    if (draggedGroupId === targetGroup.id) return;
    if (isGroupDescendant(targetGroup.id, draggedGroupId)) {
      addToast({
        kind: "warning",
        title: "Invalid folder move",
        message: "Cannot move a folder inside one of its own subfolders.",
      });
      return;
    }

    if (mode === "inside") {
      const children = groups
        .filter((g) => g.parentId === targetGroup.id && g.id !== draggedGroupId)
        .map((g) => g.id);
      children.push(draggedGroupId);
      await api.reorderGroups(children, targetGroup.id);
      if (collapsedFolders[targetGroup.id]) {
        toggleFolder(targetGroup.id);
      }
    } else {
      const parentId = targetGroup.parentId ?? null;
      const siblings = groups
        .filter((g) => (g.parentId ?? null) === parentId && g.id !== draggedGroupId)
        .map((g) => g.id);
      const targetIdx = siblings.indexOf(targetGroup.id);
      siblings.splice(targetIdx === -1 ? siblings.length : targetIdx, 0, draggedGroupId);
      await api.reorderGroups(siblings, parentId);
    }
    await refreshAllData();
  };

  const handleDropGroupOnRoot = async (draggedGroupId: string) => {
    const rootSiblings = groups
      .filter((g) => !g.parentId && g.id !== draggedGroupId)
      .map((g) => g.id);
    rootSiblings.push(draggedGroupId);
    await api.reorderGroups(rootSiblings, null);
    await refreshAllData();
  };

  const navItems: {
    id: SidebarSection;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    { id: "servers", label: "Saved Servers", icon: <Server className="w-4 h-4" /> },
    { id: "groups", label: "Server Folders", icon: <Folder className="w-4 h-4" /> },
    { id: "favorites", label: "Favorites", icon: <Star className="w-4 h-4" /> },
    { id: "recent", label: "Recent History", icon: <Clock className="w-4 h-4" /> },
    { id: "workspaces", label: "Workspaces", icon: <Layers className="w-4 h-4" /> },
    { id: "sftp", label: "File Manager", icon: <FolderKanban className="w-4 h-4" /> },
    {
      id: "tunnels",
      label: "Port Forwarding",
      icon: <Network className="w-4 h-4" />,
      badge: activeTunnelCount > 0 ? activeTunnelCount : undefined,
    },
    { id: "snippets", label: "Command Snippets", icon: <Code2 className="w-4 h-4" /> },
    { id: "settings", label: "Settings", icon: <Settings className="w-4 h-4" /> },
  ];

  const handleSelectNav = (id: SidebarSection) => {
    if (id === "sftp") {
      openSftpTab(null);
      return;
    }
    if (id === "tunnels") {
      openTunnelsTab();
      return;
    }
    if (preferences.sidebarCollapsed) {
      void updatePreferences({ sidebarCollapsed: false });
    }
    setSidebarSection(id);
  };

  const handleDuplicate = async (profileId: string) => {
    await api.duplicateProfile(profileId);
    await refreshAllData();
  };

  const handleDeleteProfile = async (profile: ServerProfile) => {
    if (!window.confirm(`Delete server profile "${profile.name}"?`)) return;
    await api.deleteProfile(profile.id);
    await refreshAllData();
  };

  const handleToggleFav = async (profile: ServerProfile) => {
    await api.toggleFavorite(profile.id, !profile.isFavorite);
    await refreshAllData();
  };

  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;
    let latestW = startW;

    const onMove = (moveEv: MouseEvent) => {
      latestW = Math.min(560, Math.max(210, startW + (moveEv.clientX - startX)));
      setDrawerWidth(latestW);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latestW));
      } catch {
        // ignore
      }
    };

    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const renderProfileCard = (p: ServerProfile, allowDrag = true) => {
    const isOnline = connectedProfileIds.has(p.id);
    const isDropTarget = dropTargetKey === `profile:${p.id}`;
    const fullAddress = `${p.username ? `${p.username}@` : ""}${p.hostname}:${p.port}`;

    return (
      <div
        key={p.id}
        draggable={allowDrag}
        title={`${p.name}\n${fullAddress}\nAuth: ${p.authMethod}`}
        onMouseEnter={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setHoveredServer({
            profile: p,
            isOnline,
            top: Math.min(window.innerHeight - 110, Math.max(48, rect.top)),
            left: rect.right + 10,
          });
        }}
        onMouseLeave={() => {
          setHoveredServer((curr) => (curr?.profile.id === p.id ? null : curr));
        }}
        onDragStart={(e) => {
          setHoveredServer(null);
          if (!allowDrag) return;
          e.stopPropagation();
          dragRef.current = { kind: "profile", id: p.id };
          setWorkspaceDrag({
            kind: "sidebar-profile",
            profileId: p.id,
            name: p.name,
          });
          e.dataTransfer.setData("text/plain", `profile:${p.id}`);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => {
          dragRef.current = null;
          setWorkspaceDrag(null);
          setDropTargetKey(null);
        }}
        onDragOver={(e) => {
          if (!allowDrag || dragRef.current?.kind !== "profile") return;
          if (dragRef.current.id === p.id) return;
          e.preventDefault();
          e.stopPropagation();
          setDropTargetKey(`profile:${p.id}`);
        }}
        onDragLeave={() => {
          if (dropTargetKey === `profile:${p.id}`) setDropTargetKey(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const dragged = dragRef.current;
          dragRef.current = null;
          setDropTargetKey(null);
          if (dragged?.kind === "profile") {
            void handleDropProfileOnProfile(dragged.id, p);
          }
        }}
        className={`group p-2.5 rounded-lg bg-obsidian-850/90 hover:bg-obsidian-800 border transition ${
          isDropTarget
            ? "border-sky-400 ring-1 ring-sky-400/50 bg-sky-950/30"
            : "border-slate-800/80 hover:border-slate-700"
        }`}
      >
        <div className="flex items-start justify-between gap-1.5">
          {allowDrag && (
            <div
              className="pt-0.5 text-slate-600 group-hover:text-slate-400 cursor-grab active:cursor-grabbing shrink-0"
              title="Drag to reorder or move into a folder"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </div>
          )}

          <div
            onClick={() => void openAndConnectProfile(p.id, false)}
            className="min-w-0 flex-1 cursor-pointer"
          >
            <div className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isOnline ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]" : "bg-slate-600"
                }`}
              />
              {p.colorTag && (
                <span
                  className="w-1.5 h-3 rounded-sm shrink-0"
                  style={{ backgroundColor: p.colorTag }}
                />
              )}
              <span className="text-xs font-semibold text-slate-100 group-hover:text-sky-300 truncate">
                {p.name}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5 pl-3.5">
              {p.username ? `${p.username}@` : ""}
              {p.hostname}:{p.port}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleToggleFav(p)}
            className={`p-1 rounded hover:bg-slate-700/60 shrink-0 ${
              p.isFavorite ? "text-amber-400" : "text-slate-600 hover:text-slate-300"
            }`}
            title="Toggle favorite"
          >
            <Star className="w-3.5 h-3.5" fill={p.isFavorite ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-800/80">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void openAndConnectProfile(p.id, false)}
              className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-[11px] font-medium"
            >
              SSH
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const session = await api.connectSsh(p.id);
                  await refreshAllData();
                  openSftpTab(session.connectionId);
                } catch (err) {
                  addToast({
                    kind: "error",
                    title: "SFTP Connection Failed",
                    message: String(err),
                  });
                }
              }}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
            >
              SFTP
            </button>
          </div>

          <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
            <button
              type="button"
              onClick={() => openProfileModal(p)}
              className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-700/60"
              title="Edit server"
            >
              <Edit3 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleDuplicate(p.id)}
              className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-700/60"
              title="Duplicate server"
            >
              <Copy className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteProfile(p)}
              className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-700/60"
              title="Delete server"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderFolderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const childGroups = groups.filter((g) => (g.parentId ?? null) === parentId);
    if (childGroups.length === 0) return null;

    return childGroups.map((g) => {
      const isCollapsed = Boolean(collapsedFolders[g.id]);
      const members = profiles.filter((p) => p.groupId === g.id);
      const nestedCount = countGroupServersRecursive(g.id);
      const isDropInside = dropTargetKey === `group-in:${g.id}`;
      const isDropBefore = dropTargetKey === `group-before:${g.id}`;

      return (
        <div
          key={g.id}
          style={{ marginLeft: depth > 0 ? 10 : 0 }}
          className={`rounded-lg border transition ${
            isDropInside
              ? "border-sky-400 bg-sky-950/30 ring-1 ring-sky-400/50"
              : isDropBefore
              ? "border-t-2 border-t-sky-400 border-slate-800/80 bg-obsidian-950/40"
              : "border-slate-800/80 bg-obsidian-950/40"
          }`}
        >
          {/* Folder Header (Draggable + Drop Target + Collapse Toggle) */}
          <div
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              dragRef.current = { kind: "group", id: g.id };
              e.dataTransfer.setData("text/plain", `group:${g.id}`);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => {
              dragRef.current = null;
              setDropTargetKey(null);
            }}
            onDragOver={(e) => {
              const dragged = dragRef.current;
              if (!dragged) return;
              if (dragged.kind === "group" && dragged.id === g.id) return;
              e.preventDefault();
              e.stopPropagation();
              if (dragged.kind === "group") {
                const rect = e.currentTarget.getBoundingClientRect();
                const isTopZone = e.clientY - rect.top < rect.height * 0.32;
                setDropTargetKey(
                  isTopZone ? `group-before:${g.id}` : `group-in:${g.id}`
                );
              } else {
                setDropTargetKey(`group-in:${g.id}`);
              }
            }}
            onDragLeave={() => {
              if (
                dropTargetKey === `group-in:${g.id}` ||
                dropTargetKey === `group-before:${g.id}`
              ) {
                setDropTargetKey(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const dragged = dragRef.current;
              const currentKey = dropTargetKey;
              dragRef.current = null;
              setDropTargetKey(null);
              if (!dragged) return;
              if (dragged.kind === "profile") {
                void handleDropProfileOnGroup(dragged.id, g.id);
              } else if (dragged.kind === "group") {
                const mode =
                  currentKey === `group-before:${g.id}` ? "before" : "inside";
                void handleDropGroupOnGroup(dragged.id, g, mode);
              }
            }}
            className="flex items-center justify-between px-2 py-1.5 gap-1 cursor-pointer hover:bg-obsidian-850/60 rounded-t-lg"
            onClick={() => toggleFolder(g.id)}
          >
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <GripVertical className="w-3 h-3 text-slate-600 shrink-0 cursor-grab" />
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              {isCollapsed ? (
                <Folder className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              )}
              <span className="text-xs font-semibold text-slate-200 truncate">
                {g.name}
              </span>
              <span className="text-[10px] text-slate-500 shrink-0">
                ({nestedCount})
              </span>
            </div>

            <div
              className="flex items-center gap-0.5 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  setSubfolderParentId(
                    subfolderParentId === g.id ? null : g.id
                  );
                  setSubfolderName("");
                  if (isCollapsed) toggleFolder(g.id);
                }}
                className="p-1 text-slate-500 hover:text-sky-300"
                title="Add nested subfolder"
              >
                <FolderPlus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (
                    !window.confirm(
                      `Delete folder "${g.name}" and its nested subfolders? (Servers inside will move to Ungrouped)`
                    )
                  ) {
                    return;
                  }
                  await api.deleteGroup(g.id);
                  await refreshAllData();
                }}
                className="p-1 text-slate-500 hover:text-rose-400"
                title="Delete folder"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Inline Subfolder Creator */}
          {subfolderParentId === g.id && !isCollapsed && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!subfolderName.trim()) return;
                const siblingCount = groups.filter((x) => x.parentId === g.id).length;
                await api.saveGroup(
                  null,
                  subfolderName.trim(),
                  g.id,
                  "#38bdf8",
                  siblingCount
                );
                setSubfolderName("");
                setSubfolderParentId(null);
                await refreshAllData();
              }}
              className="flex gap-1 px-2 pb-1.5"
            >
              <input
                type="text"
                autoFocus
                value={subfolderName}
                onChange={(e) => setSubfolderName(e.target.value)}
                placeholder="Subfolder name..."
                className="flex-1 px-2 py-1 rounded bg-obsidian-950 border border-sky-500/50 text-[11px] text-slate-100 focus:outline-none"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded bg-sky-500 text-slate-950 font-semibold text-[11px]"
              >
                Add
              </button>
            </form>
          )}

          {/* Folder Body (Nested Subfolders + Servers) */}
          {!isCollapsed && (
            <div className="px-2 pb-2 space-y-1.5">
              {renderFolderTree(g.id, depth + 1)}
              {members.length === 0 &&
              groups.filter((x) => x.parentId === g.id).length === 0 ? (
                <div className="text-[11px] text-slate-500 px-1 py-1 italic">
                  Drop servers or subfolders here
                </div>
              ) : (
                members.map((m) => renderProfileCard(m, true))
              )}
            </div>
          )}
        </div>
      );
    });
  };

  const filteredProfiles = profiles.filter(
    (p) =>
      p.name.toLowerCase().includes(serverSearch.toLowerCase()) ||
      p.hostname.toLowerCase().includes(serverSearch.toLowerCase()) ||
      p.username.toLowerCase().includes(serverSearch.toLowerCase())
  );

  const filteredSnippets = snippets.filter(
    (s) =>
      s.name.toLowerCase().includes(snippetSearch.toLowerCase()) ||
      s.category.toLowerCase().includes(snippetSearch.toLowerCase()) ||
      s.command.toLowerCase().includes(snippetSearch.toLowerCase())
  );

  const ungroupedProfiles = profiles.filter((p) => !p.groupId);

  if (preferences.sidebarCollapsed) {
    return null;
  }

  return (
    <aside className="relative flex h-full shrink-0 bg-obsidian-900 border-r border-slate-800/90 select-none">
      {/* Narrow Icon Rail */}
      <div className="flex flex-col items-center justify-between w-12 py-2 bg-obsidian-950 border-r border-slate-800/80">
        <div className="flex flex-col items-center gap-1.5">
          {navItems.map((item) => {
            const active = sidebarSection === item.id && !preferences.sidebarCollapsed;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                title={item.label}
                className={`relative flex items-center justify-center w-9 h-9 rounded-lg transition ${
                  active
                    ? "bg-sky-500/20 text-sky-400 border border-sky-500/40"
                    : "text-slate-400 hover:text-slate-100 hover:bg-obsidian-800"
                }`}
              >
                {item.icon}
                {item.badge !== undefined && (
                  <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-bold flex items-center justify-center">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() =>
            void updatePreferences({
              sidebarCollapsed: !preferences.sidebarCollapsed,
            })
          }
          className="flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-obsidian-800"
          title={preferences.sidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
        >
          {preferences.sidebarCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Expandable & Resizable Drawer Panel */}
      <div
        style={{ width: `${drawerWidth}px` }}
        className="flex flex-col h-full overflow-hidden shrink-0"
      >
          {/* Section Header */}
          <div className="flex items-center justify-between px-3.5 h-10 border-b border-slate-800/80 shrink-0">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
              {navItems.find((n) => n.id === sidebarSection)?.label}
            </span>

            {(sidebarSection === "servers" ||
              sidebarSection === "favorites" ||
              sidebarSection === "groups") && (
              <button
                type="button"
                onClick={() => openProfileModal(null)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-[11px] transition"
              >
                <Plus className="w-3 h-3" />
                New
              </button>
            )}

            {sidebarSection === "snippets" && (
              <button
                type="button"
                onClick={() =>
                  setSnippetForm({
                    id: null,
                    name: "",
                    category: "General",
                    command: "",
                    description: "",
                    isDestructive: false,
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-[11px] transition"
              >
                <Plus className="w-3 h-3" />
                Add
              </button>
            )}
          </div>

          {/* Drawer Content */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {sidebarSection === "servers" && (
              <>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={serverSearch}
                    onChange={(e) => setServerSearch(e.target.value)}
                    placeholder="Filter servers..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-sky-500/60"
                  />
                </div>

                {serverSearch.trim() ? (
                  filteredProfiles.length === 0 ? (
                    <div className="text-center py-8 text-xs text-slate-500">
                      No matching servers found.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredProfiles.map((p) => renderProfileCard(p, false))}
                    </div>
                  )
                ) : (
                  <>
                    {groups.length > 0 && (
                      <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
                        <span>Drag to reorder / nest</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setAllFoldersCollapsed(false)}
                            className="hover:text-sky-300"
                          >
                            Expand
                          </button>
                          <button
                            type="button"
                            onClick={() => setAllFoldersCollapsed(true)}
                            className="hover:text-sky-300"
                          >
                            Collapse
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">{renderFolderTree(null, 0)}</div>

                    <div
                      onDragOver={(e) => {
                        if (!dragRef.current) return;
                        e.preventDefault();
                        setDropTargetKey("root-ungrouped");
                      }}
                      onDragLeave={() => {
                        if (dropTargetKey === "root-ungrouped") {
                          setDropTargetKey(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const dragged = dragRef.current;
                        dragRef.current = null;
                        setDropTargetKey(null);
                        if (dragged?.kind === "profile") {
                          void handleDropProfileOnGroup(dragged.id, null);
                        } else if (dragged?.kind === "group") {
                          void handleDropGroupOnRoot(dragged.id);
                        }
                      }}
                      className={`pt-1 rounded-lg transition ${
                        dropTargetKey === "root-ungrouped"
                          ? "p-2 border border-dashed border-sky-400 bg-sky-950/20"
                          : ""
                      }`}
                    >
                      {groups.length > 0 && (
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                          Ungrouped ({ungroupedProfiles.length})
                        </div>
                      )}
                      {ungroupedProfiles.length === 0 && groups.length === 0 ? (
                        <div className="text-center py-8 text-xs text-slate-500">
                          No servers yet. Click + New to add your first SSH server.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {ungroupedProfiles.map((p) => renderProfileCard(p, true))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </>
            )}

            {sidebarSection === "favorites" && (
              <>
                {profiles.filter((p) => p.isFavorite).length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500">
                    Star any server profile to pin it to Favorites.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {profiles
                      .filter((p) => p.isFavorite)
                      .map((p) => renderProfileCard(p, false))}
                  </div>
                )}
              </>
            )}

            {sidebarSection === "groups" && (
              <>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newGroupName.trim()) return;
                    const rootCount = groups.filter((g) => !g.parentId).length;
                    await api.saveGroup(
                      null,
                      newGroupName.trim(),
                      null,
                      "#38bdf8",
                      rootCount
                    );
                    setNewGroupName("");
                    await refreshAllData();
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="New root folder name..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-sky-500/60"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
                    title="Create root folder"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                </form>

                {groups.length > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
                    <span>Drag folders/servers to nest or order</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAllFoldersCollapsed(false)}
                        className="hover:text-sky-300"
                      >
                        Expand
                      </button>
                      <button
                        type="button"
                        onClick={() => setAllFoldersCollapsed(true)}
                        className="hover:text-sky-300"
                      >
                        Collapse
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">{renderFolderTree(null, 0)}</div>

                {/* Ungrouped / Root Drop Zone */}
                <div
                  onDragOver={(e) => {
                    if (!dragRef.current) return;
                    e.preventDefault();
                    setDropTargetKey("groups-root-drop");
                  }}
                  onDragLeave={() => {
                    if (dropTargetKey === "groups-root-drop") {
                      setDropTargetKey(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const dragged = dragRef.current;
                    dragRef.current = null;
                    setDropTargetKey(null);
                    if (dragged?.kind === "profile") {
                      void handleDropProfileOnGroup(dragged.id, null);
                    } else if (dragged?.kind === "group") {
                      void handleDropGroupOnRoot(dragged.id);
                    }
                  }}
                  className={`pt-2 rounded-lg transition ${
                    dropTargetKey === "groups-root-drop"
                      ? "p-2 border border-dashed border-sky-400 bg-sky-950/20"
                      : ""
                  }`}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    Ungrouped / Root Drop Zone ({ungroupedProfiles.length})
                  </div>
                  <div className="space-y-1.5">
                    {ungroupedProfiles.map((p) => renderProfileCard(p, true))}
                  </div>
                </div>
              </>
            )}

            {sidebarSection === "recent" && (
              <>
                {history.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500">
                    No recent connection attempts recorded yet.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {history.map((h) => (
                      <div
                        key={h.id}
                        onClick={() => {
                          const exists = profiles.some((p) => p.id === h.profileId);
                          if (exists) void openAndConnectProfile(h.profileId, false);
                        }}
                        className="p-2 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-800/80 cursor-pointer"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-200 truncate">
                            {h.profileName}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                              h.status === "connected"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-rose-500/15 text-rose-300"
                            }`}
                          >
                            {h.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate">
                          {h.username ? `${h.username}@` : ""}
                          {h.hostname}:{h.port}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {new Date(h.connectedAt).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {sidebarSection === "workspaces" && (
              <>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const name = workspaceName.trim() || `Workspace ${workspaces.length + 1}`;
                    await saveCurrentWorkspace(name);
                    setWorkspaceName("");
                  }}
                  className="space-y-1.5 p-2.5 rounded-lg bg-obsidian-850 border border-slate-800"
                >
                  <div className="text-xs font-medium text-slate-200">
                    Save Active Tabs & Split Layout
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="e.g. Prod Cluster 4-Node"
                      className="flex-1 px-2.5 py-1.5 rounded bg-obsidian-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-sky-500/60"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
                    >
                      <Save className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </form>

                {workspaces.length === 0 ? (
                  <div className="text-center py-6 text-xs text-slate-500">
                    Save multi-tab & split terminal layouts to restore them anytime.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {workspaces.map((ws) => (
                      <div
                        key={ws.id}
                        className="p-2.5 rounded-lg bg-obsidian-850 border border-slate-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-200 truncate">
                            {ws.name}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {new Date(ws.updatedAt).toLocaleString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void restoreWorkspace(ws)}
                            className="px-2 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 text-[11px] font-medium"
                          >
                            Restore
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteWorkspace(ws.id);
                              await refreshAllData();
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {sidebarSection === "snippets" && (
              <>
                {snippetForm && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await api.saveSnippet(snippetForm);
                      setSnippetForm(null);
                      await refreshAllData();
                    }}
                    className="p-2.5 rounded-lg bg-obsidian-850 border border-sky-500/40 space-y-2"
                  >
                    <div className="text-xs font-semibold text-sky-300">
                      {snippetForm.id ? "Edit Snippet" : "New Command Snippet"}
                    </div>
                    <input
                      type="text"
                      required
                      value={snippetForm.name}
                      onChange={(e) =>
                        setSnippetForm({ ...snippetForm, name: e.target.value })
                      }
                      placeholder="Snippet title"
                      className="w-full px-2 py-1 rounded bg-obsidian-950 border border-slate-800 text-xs text-slate-100"
                    />
                    <input
                      type="text"
                      required
                      value={snippetForm.category}
                      onChange={(e) =>
                        setSnippetForm({ ...snippetForm, category: e.target.value })
                      }
                      placeholder="Category (e.g. Docker, Proxmox)"
                      className="w-full px-2 py-1 rounded bg-obsidian-950 border border-slate-800 text-xs text-slate-100"
                    />
                    <textarea
                      required
                      rows={3}
                      value={snippetForm.command}
                      onChange={(e) =>
                        setSnippetForm({ ...snippetForm, command: e.target.value })
                      }
                      placeholder="Shell command..."
                      className="w-full px-2 py-1 rounded bg-obsidian-950 border border-slate-800 text-xs font-mono text-slate-100"
                    />
                    <label className="flex items-center gap-2 text-[11px] text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={snippetForm.isDestructive}
                        onChange={(e) =>
                          setSnippetForm({
                            ...snippetForm,
                            isDestructive: e.target.checked,
                          })
                        }
                      />
                      Require confirmation (destructive)
                    </label>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSnippetForm(null)}
                        className="px-2 py-1 rounded bg-slate-800 text-slate-300 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-2.5 py-1 rounded bg-sky-500 text-slate-950 font-semibold text-xs"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                )}

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={snippetSearch}
                    onChange={(e) => setSnippetSearch(e.target.value)}
                    placeholder="Search snippets..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-sky-500/60"
                  />
                </div>

                <div className="space-y-2">
                  {filteredSnippets.map((snip: CommandSnippet) => (
                    <div
                      key={snip.id}
                      className="p-2.5 rounded-lg bg-obsidian-850 border border-slate-800/90 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 font-medium">
                            {snip.category}
                          </span>
                          {snip.isDestructive && (
                            <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                              Caution
                            </span>
                          )}
                          <div className="text-xs font-semibold text-slate-100 mt-1">
                            {snip.name}
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setSnippetForm({
                                id: snip.id,
                                name: snip.name,
                                category: snip.category,
                                command: snip.command,
                                description: snip.description ?? "",
                                isDestructive: snip.isDestructive,
                              })
                            }
                            className="p-1 text-slate-400 hover:text-slate-100"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteSnippet(snip.id);
                              await refreshAllData();
                            }}
                            className="p-1 text-slate-400 hover:text-rose-400"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <pre className="p-1.5 rounded bg-obsidian-950 text-[11px] font-mono text-slate-300 overflow-x-auto">
                        {snip.command}
                      </pre>

                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            void executeSnippetOrCommand(
                              snip.command,
                              false,
                              snip.isDestructive
                            )
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1 py-1 px-2 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-[11px] font-medium"
                        >
                          <Play className="w-3 h-3" /> Run Active
                        </button>
                        {broadcastEnabled && (
                          <button
                            type="button"
                            onClick={() =>
                              void executeSnippetOrCommand(
                                snip.command,
                                true,
                                snip.isDestructive
                              )
                            }
                            className="inline-flex items-center justify-center gap-1 py-1 px-2 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[11px] font-medium"
                            title="Broadcast snippet to selected terminals"
                          >
                            <Radio className="w-3 h-3" /> Broadcast
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {sidebarSection === "settings" && (
              <div className="space-y-4 text-xs">
                <div className="space-y-2">
                  <div className="font-semibold text-slate-200">Terminal Appearance</div>
                  <label className="block text-slate-400">
                    Color Theme
                    <select
                      value={preferences.terminalTheme}
                      onChange={(e) =>
                        void updatePreferences({ terminalTheme: e.target.value })
                      }
                      className="mt-1 w-full px-2.5 py-1.5 rounded bg-obsidian-950 border border-slate-800 text-slate-100"
                    >
                      {Object.values(TERMINAL_THEMES).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-slate-400">
                    Font Size ({preferences.terminalFontSize}px)
                    <input
                      type="range"
                      min={11}
                      max={22}
                      value={preferences.terminalFontSize}
                      onChange={(e) =>
                        void updatePreferences({
                          terminalFontSize: Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full accent-sky-400"
                    />
                  </label>

                  <label className="block text-slate-400">
                    Font Family
                    <input
                      type="text"
                      value={preferences.terminalFontFamily}
                      onChange={(e) =>
                        void updatePreferences({
                          terminalFontFamily: e.target.value,
                        })
                      }
                      className="mt-1 w-full px-2 py-1.5 rounded bg-obsidian-950 border border-slate-800 text-slate-100 font-mono text-[11px]"
                    />
                  </label>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="font-semibold text-slate-200">
                    Monitoring & Safety
                  </div>

                  <label className="flex items-center justify-between text-slate-300">
                    <span>Enable Server Monitoring</span>
                    <input
                      type="checkbox"
                      checked={preferences.monitoringEnabled}
                      onChange={(e) =>
                        void updatePreferences({
                          monitoringEnabled: e.target.checked,
                        })
                      }
                    />
                  </label>

                  <label className="block text-slate-400">
                    Refresh Interval ({preferences.monitoringIntervalSecs}s)
                    <input
                      type="range"
                      min={2}
                      max={30}
                      value={preferences.monitoringIntervalSecs}
                      onChange={(e) =>
                        void updatePreferences({
                          monitoringIntervalSecs: Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full accent-sky-400"
                    />
                  </label>

                  <label className="flex items-center justify-between text-slate-300">
                    <span>Confirm Destructive Broadcast</span>
                    <input
                      type="checkbox"
                      checked={preferences.confirmDestructiveBroadcast}
                      onChange={(e) =>
                        void updatePreferences({
                          confirmDestructiveBroadcast: e.target.checked,
                        })
                      }
                    />
                  </label>

                  <label className="flex items-center justify-between text-slate-300">
                    <span>Backup Remote File on Save (.bak)</span>
                    <input
                      type="checkbox"
                      checked={preferences.createRemoteBackupOnSave}
                      onChange={(e) =>
                        void updatePreferences({
                          createRemoteBackupOnSave: e.target.checked,
                        })
                      }
                    />
                  </label>
                </div>

                {/* Known Hosts Management */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Trusted SSH Known Hosts ({knownHosts.length})</span>
                  </div>
                  {knownHosts.length === 0 ? (
                    <div className="text-[11px] text-slate-500">
                      No trusted host keys saved yet.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {knownHosts.map((kh) => (
                        <div
                          key={kh.id}
                          className="p-2 rounded bg-obsidian-950 border border-slate-800 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] text-slate-200 truncate">
                              {kh.hostname}:{kh.port}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate font-mono">
                              {kh.keyType} · {kh.fingerprint}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteKnownHost(kh.id);
                              await refreshAllData();
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                            title="Revoke trusted host key"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

      {/* Resizable Right Edge Handle */}
      <div
        onMouseDown={startSidebarResize}
        className="w-1 h-full shrink-0 cursor-col-resize bg-transparent hover:bg-sky-500/80 active:bg-sky-400 transition-colors"
        title="Drag left or right to resize sidebar"
      />

      {/* Rich Floating Hover Tooltip for Server IP & Details */}
      {hoveredServer && (
        <div
          style={{ top: hoveredServer.top, left: hoveredServer.left }}
          className="pointer-events-none fixed z-50 max-w-xs p-2.5 rounded-lg bg-obsidian-850/95 backdrop-blur-md border border-slate-700 shadow-2xl text-xs"
        >
          <div className="flex items-center gap-1.5 font-semibold text-slate-100">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hoveredServer.isOnline ? "bg-emerald-400" : "bg-slate-500"
              }`}
            />
            <span className="truncate">{hoveredServer.profile.name}</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-sky-300 break-all">
            {hoveredServer.profile.username
              ? `${hoveredServer.profile.username}@`
              : ""}
            {hoveredServer.profile.hostname}:{hoveredServer.profile.port}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
            <span>Auth: {hoveredServer.profile.authMethod}</span>
            <span>·</span>
            <span>{hoveredServer.isOnline ? "Connected" : "Offline"}</span>
          </div>
        </div>
      )}
    </aside>
  );
};
