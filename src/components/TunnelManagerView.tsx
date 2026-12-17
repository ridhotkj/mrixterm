import React, { useState } from "react";
import {
  ArrowRightLeft,
  Edit3,
  Play,
  Plus,
  Square,
  Trash2,
} from "lucide-react";
import { formatBytes } from "../lib/format";
import { api } from "../lib/tauri";
import { useAppStore } from "../store/useAppStore";
import type { TunnelConfig, TunnelInput, TunnelType } from "../types";

export const TunnelManagerView: React.FC = () => {
  const profiles = useAppStore((s) => s.profiles);
  const tunnels = useAppStore((s) => s.tunnels);
  const tunnelStatuses = useAppStore((s) => s.tunnelStatuses);
  const refreshAllData = useAppStore((s) => s.refreshAllData);
  const addToast = useAppStore((s) => s.addToast);

  const [editingForm, setEditingForm] = useState<TunnelInput | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const openNewForm = () => {
    setEditingForm({
      id: null,
      name: "",
      profileId: profiles[0]?.id ?? "",
      tunnelType: "local",
      localBindAddress: "127.0.0.1",
      localPort: 8080,
      destinationHost: "127.0.0.1",
      destinationPort: 80,
      remoteBindAddress: "127.0.0.1",
      autoStart: false,
      autoReconnect: true,
    });
  };

  const openEditForm = (t: TunnelConfig) => {
    setEditingForm({
      id: t.id,
      name: t.name,
      profileId: t.profileId,
      tunnelType: t.tunnelType,
      localBindAddress: t.localBindAddress,
      localPort: t.localPort,
      destinationHost: t.destinationHost ?? "127.0.0.1",
      destinationPort: t.destinationPort ?? 80,
      remoteBindAddress: t.remoteBindAddress ?? "127.0.0.1",
      autoStart: t.autoStart,
      autoReconnect: t.autoReconnect,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingForm) return;
    try {
      await api.saveTunnel({
        ...editingForm,
        destinationHost:
          editingForm.tunnelType === "dynamic"
            ? null
            : editingForm.destinationHost,
        destinationPort:
          editingForm.tunnelType === "dynamic"
            ? null
            : editingForm.destinationPort,
      });
      setEditingForm(null);
      await refreshAllData();
      addToast({
        kind: "success",
        title: "SSH Tunnel Saved",
      });
    } catch (err) {
      addToast({
        kind: "error",
        title: "Failed to save tunnel",
        message: String(err),
      });
    }
  };

  const handleStart = async (tunnelId: string) => {
    setBusyId(tunnelId);
    try {
      await api.startTunnel(tunnelId);
      await refreshAllData();
      addToast({
        kind: "success",
        title: "SSH Tunnel Active",
      });
    } catch (err) {
      addToast({
        kind: "error",
        title: "Tunnel Startup Failed",
        message: String(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleStop = async (tunnelId: string) => {
    setBusyId(tunnelId);
    const prevConnId = tunnelStatuses[tunnelId]?.connectionId;
    try {
      await api.stopTunnel(tunnelId);
      await refreshAllData();
      if (prevConnId) {
        await useAppStore.getState().cleanupUnusedConnections([prevConnId]);
        await refreshAllData();
      }
    } catch (err) {
      addToast({
        kind: "error",
        title: "Failed to stop tunnel",
        message: String(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col w-full h-full bg-obsidian-950 p-6 overflow-y-auto text-xs select-none">
      <div className="max-w-5xl w-full mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-base font-bold text-slate-100">
              SSH Port Forwarding Manager
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Configure Local (-L), Remote (-R), and Dynamic SOCKS5 (-D) encrypted
              tunnels without manual CLI commands
            </p>
          </div>
          <button
            type="button"
            onClick={openNewForm}
            disabled={profiles.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-bold"
          >
            <Plus className="w-4 h-4" />
            New SSH Tunnel
          </button>
        </div>

        {profiles.length === 0 && (
          <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/30 text-amber-200">
            Create at least one SSH server profile in the left sidebar before adding
            port forwarding rules.
          </div>
        )}

        {/* Create / Edit Tunnel Card */}
        {editingForm && (
          <form
            onSubmit={(e) => void handleSave(e)}
            className="p-5 rounded-xl bg-obsidian-900 border border-sky-500/40 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-sky-300">
                {editingForm.id ? "Edit SSH Tunnel" : "Configure New SSH Tunnel"}
              </span>
              <div className="flex gap-1.5">
                {(
                  [
                    ["local", "Local Forwarding (-L)"],
                    ["remote", "Remote Forwarding (-R)"],
                    ["dynamic", "Dynamic SOCKS5 (-D)"],
                  ] as [TunnelType, string][]
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() =>
                      setEditingForm({ ...editingForm, tunnelType: kind })
                    }
                    className={`px-3 py-1 rounded-md border font-medium ${
                      editingForm.tunnelType === kind
                        ? "bg-sky-500/20 border-sky-500 text-sky-300"
                        : "bg-obsidian-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-slate-300">
                Tunnel Name *
                <input
                  type="text"
                  required
                  value={editingForm.name}
                  onChange={(e) =>
                    setEditingForm({ ...editingForm, name: e.target.value })
                  }
                  placeholder="e.g. Postgres Prod Tunnel"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100"
                />
              </label>

              <label className="block text-slate-300">
                SSH Server Profile *
                <select
                  required
                  value={editingForm.profileId}
                  onChange={(e) =>
                    setEditingForm({ ...editingForm, profileId: e.target.value })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.username ? `${p.username}@` : ""}{p.hostname}:{p.port})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-4 gap-3">
              {editingForm.tunnelType !== "remote" ? (
                <>
                  <label className="block text-slate-300">
                    Local Bind Address
                    <input
                      type="text"
                      required
                      value={editingForm.localBindAddress}
                      onChange={(e) =>
                        setEditingForm({
                          ...editingForm,
                          localBindAddress: e.target.value,
                        })
                      }
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                    />
                  </label>
                  <label className="block text-slate-300">
                    Local Listen Port *
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      required
                      value={editingForm.localPort}
                      onChange={(e) =>
                        setEditingForm({
                          ...editingForm,
                          localPort: Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="block text-slate-300">
                    Remote Bind Address
                    <input
                      type="text"
                      required
                      value={editingForm.remoteBindAddress ?? "127.0.0.1"}
                      onChange={(e) =>
                        setEditingForm({
                          ...editingForm,
                          remoteBindAddress: e.target.value,
                        })
                      }
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                    />
                  </label>
                  <label className="block text-slate-300">
                    Remote Listen Port *
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      required
                      value={editingForm.localPort}
                      onChange={(e) =>
                        setEditingForm({
                          ...editingForm,
                          localPort: Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                    />
                  </label>
                </>
              )}

              {editingForm.tunnelType !== "dynamic" && (
                <>
                  <label className="block text-slate-300">
                    Destination Host *
                    <input
                      type="text"
                      required
                      value={editingForm.destinationHost ?? ""}
                      onChange={(e) =>
                        setEditingForm({
                          ...editingForm,
                          destinationHost: e.target.value,
                        })
                      }
                      placeholder="127.0.0.1"
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                    />
                  </label>
                  <label className="block text-slate-300">
                    Destination Port *
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      required
                      value={editingForm.destinationPort ?? 80}
                      onChange={(e) =>
                        setEditingForm({
                          ...editingForm,
                          destinationPort: Number(e.target.value),
                        })
                      }
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 font-mono text-slate-100"
                    />
                  </label>
                </>
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-5">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingForm.autoStart}
                    onChange={(e) =>
                      setEditingForm({
                        ...editingForm,
                        autoStart: e.target.checked,
                      })
                    }
                  />
                  Auto-start when SSH connects
                </label>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingForm.autoReconnect}
                    onChange={(e) =>
                      setEditingForm({
                        ...editingForm,
                        autoReconnect: e.target.checked,
                      })
                    }
                  />
                  Auto-reconnect on interruption
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingForm(null)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold"
                >
                  Save Tunnel
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Configured Tunnels Table */}
        <div className="rounded-xl bg-obsidian-900 border border-slate-800 overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead className="bg-obsidian-950/70 text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-3">Name</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Server Profile</th>
                <th className="py-2.5 px-3">Forwarding Route</th>
                <th className="py-2.5 px-3 text-right">Traffic</th>
                <th className="py-2.5 px-4 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {tunnels.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No SSH port forwarding rules configured yet.
                  </td>
                </tr>
              ) : (
                tunnels.map((t) => {
                  const prof = profiles.find((p) => p.id === t.profileId);
                  const st = tunnelStatuses[t.id];
                  const isActive = st?.status === "active";
                  const isBusy = busyId === t.id;

                  const routeLabel =
                    t.tunnelType === "dynamic"
                      ? `SOCKS5 ${t.localBindAddress}:${t.localPort} ➔ Dynamic`
                      : t.tunnelType === "local"
                      ? `${t.localBindAddress}:${t.localPort} ➔ ${t.destinationHost}:${t.destinationPort}`
                      : `Remote ${t.remoteBindAddress ?? "127.0.0.1"}:${t.localPort} ➔ ${t.destinationHost}:${t.destinationPort}`;

                  return (
                    <tr key={t.id} className="hover:bg-obsidian-850/60">
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            isActive
                              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isActive ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
                            }`}
                          />
                          {isActive ? "Active" : "Stopped"}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-100">
                        {t.name}
                        {t.autoStart && (
                          <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                            Auto
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 uppercase font-mono text-[11px] text-amber-300">
                        {t.tunnelType === "local"
                          ? "-L Local"
                          : t.tunnelType === "remote"
                          ? "-R Remote"
                          : "-D SOCKS5"}
                      </td>
                      <td className="py-3 px-3 text-slate-300">
                        {prof ? prof.name : "Deleted Profile"}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-300">
                        <span className="inline-flex items-center gap-1.5">
                          <ArrowRightLeft className="w-3 h-3 text-sky-400" />
                          {routeLabel}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-[11px] text-slate-400">
                        {formatBytes(st?.bytesTransferred ?? 0)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          {isActive ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStop(t.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-semibold"
                            >
                              <Square className="w-3 h-3" /> Stop
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStart(t.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-semibold"
                            >
                              <Play className="w-3 h-3" /> Start
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditForm(t)}
                            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100"
                            title="Edit tunnel"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`Delete tunnel "${t.name}"?`)) return;
                              await api.deleteTunnel(t.id);
                              await refreshAllData();
                            }}
                            className="p-1.5 rounded hover:bg-rose-950 text-slate-400 hover:text-rose-400"
                            title="Delete tunnel"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
