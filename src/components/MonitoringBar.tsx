import React, { useEffect } from "react";
import {
  Activity,
  ArrowDownUp,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  HardDrive,
  MemoryStick,
  Wifi,
} from "lucide-react";
import { formatBytes, formatRate, formatUptime } from "../lib/format";
import { api, isTauriRuntime } from "../lib/tauri";
import { useAppStore } from "../store/useAppStore";

export const MonitoringBar: React.FC = () => {
  const sessions = useAppStore((s) => s.sessions);
  const selectedConnectionId = useAppStore((s) => s.selectedMonitorConnectionId);
  const metricsByConnection = useAppStore((s) => s.metricsByConnection);
  const preferences = useAppStore((s) => s.preferences);
  const transfers = useAppStore((s) => s.transfers);
  const tunnelStatuses = useAppStore((s) => s.tunnelStatuses);

  const setSelectedMonitorConnection = useAppStore(
    (s) => s.setSelectedMonitorConnection
  );
  const updatePreferences = useAppStore((s) => s.updatePreferences);

  const sessionList = Object.values(sessions);
  const activeConnId =
    selectedConnectionId && sessions[selectedConnectionId]
      ? selectedConnectionId
      : sessionList[0]?.connectionId ?? null;

  // Background lightweight polling without blocking terminal interaction
  useEffect(() => {
    if (
      !isTauriRuntime() ||
      !preferences.monitoringEnabled ||
      !activeConnId
    ) {
      return;
    }

    let cancelled = false;
    let inFlight = false;

    const pollOnce = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const data = await api.pollServerMetrics(activeConnId);
        if (!cancelled) {
          useAppStore.setState((s) => ({
            metricsByConnection: {
              ...s.metricsByConnection,
              [activeConnId]: data,
            },
          }));
        }
      } catch {
        // Silently ignore transient monitoring errors so terminal UX is never disrupted
      } finally {
        inFlight = false;
      }
    };

    void pollOnce();
    const intervalMs = Math.max(2000, preferences.monitoringIntervalSecs * 1000);
    const timer = setInterval(() => void pollOnce(), intervalMs);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    activeConnId,
    preferences.monitoringEnabled,
    preferences.monitoringIntervalSecs,
  ]);

  const metrics = activeConnId ? metricsByConnection[activeConnId] : undefined;
  const activeTransfers = Object.values(transfers).filter(
    (t) => t.status === "transferring"
  ).length;
  const activeTunnels = Object.values(tunnelStatuses).filter(
    (t) => t.status === "active"
  ).length;

  const cpuPct =
    metrics?.cpuPercent !== null && metrics?.cpuPercent !== undefined
      ? `${metrics.cpuPercent.toFixed(1)}%`
      : "—";

  const ramPct =
    metrics?.ramUsedBytes && metrics?.ramTotalBytes
      ? Math.round((metrics.ramUsedBytes / metrics.ramTotalBytes) * 100)
      : null;

  const diskPct =
    metrics?.diskUsedBytes && metrics?.diskTotalBytes
      ? Math.round((metrics.diskUsedBytes / metrics.diskTotalBytes) * 100)
      : null;

  return (
    <footer className="flex flex-col shrink-0 bg-obsidian-900 border-t border-slate-800/90 text-[11px] text-slate-300 select-none">
      {/* Expandable Detail Telemetry Strip */}
      {preferences.bottomPanelExpanded && activeConnId && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 px-3 py-2 bg-obsidian-950/80 border-b border-slate-800/70">
          <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="flex items-center gap-1">
                <Cpu className="w-3.5 h-3.5 text-sky-400" /> CPU Usage
              </span>
              <span className="font-mono font-semibold text-slate-100">
                {cpuPct}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                style={{
                  width: `${Math.min(100, metrics?.cpuPercent ?? 0)}%`,
                }}
                className="h-full bg-sky-400 transition-all"
              />
            </div>
          </div>

          <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="flex items-center gap-1">
                <MemoryStick className="w-3.5 h-3.5 text-violet-400" /> Memory
              </span>
              <span className="font-mono font-semibold text-slate-100">
                {ramPct !== null ? `${ramPct}%` : "—"}
              </span>
            </div>
            <div className="text-[10px] font-mono text-slate-400 truncate">
              {formatBytes(metrics?.ramUsedBytes)} /{" "}
              {formatBytes(metrics?.ramTotalBytes)}
            </div>
          </div>

          <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="flex items-center gap-1">
                <HardDrive className="w-3.5 h-3.5 text-emerald-400" /> Root Disk
              </span>
              <span className="font-mono font-semibold text-slate-100">
                {diskPct !== null ? `${diskPct}%` : "—"}
              </span>
            </div>
            <div className="text-[10px] font-mono text-slate-400 truncate">
              {formatBytes(metrics?.diskUsedBytes)} /{" "}
              {formatBytes(metrics?.diskTotalBytes)}
            </div>
          </div>

          <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
            <div className="flex items-center gap-1 text-slate-400 mb-1">
              <ArrowDownUp className="w-3.5 h-3.5 text-amber-400" /> Network I/O
            </div>
            <div className="text-[10px] font-mono text-slate-200 truncate">
              RX {formatRate(metrics?.netRxBytesPerSec)} · TX{" "}
              {formatRate(metrics?.netTxBytesPerSec)}
            </div>
          </div>

          <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
            <div className="flex items-center gap-1 text-slate-400 mb-1">
              <Activity className="w-3.5 h-3.5 text-rose-400" /> Load Average
            </div>
            <div className="text-[10px] font-mono text-slate-200">
              {metrics?.loadAvg
                ? metrics.loadAvg.map((v) => v.toFixed(2)).join(" / ")
                : "Unavailable"}
            </div>
          </div>

          <div className="p-2 rounded-lg bg-obsidian-900 border border-slate-800/80">
            <div className="flex items-center gap-1 text-slate-400 mb-1">
              <Clock className="w-3.5 h-3.5 text-cyan-400" /> System Uptime
            </div>
            <div className="text-[10px] font-mono text-slate-200 truncate">
              {formatUptime(metrics?.uptimeSecs)}
            </div>
          </div>
        </div>
      )}

      {/* Compact Always-Visible Status Bar */}
      <div className="flex items-center justify-between px-3 h-7">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
            <Wifi
              className={`w-3 h-3 ${
                sessionList.length > 0 ? "text-emerald-400" : "text-slate-500"
              }`}
            />
            <span>{sessionList.length} SSH Connected</span>
          </span>

          {activeTunnels > 0 && (
            <span className="text-amber-300 font-mono">
              {activeTunnels} Tunnel(s) Active
            </span>
          )}

          {activeTransfers > 0 && (
            <span className="text-sky-300 font-mono animate-pulse">
              {activeTransfers} SFTP Transfer(s) Running
            </span>
          )}

          {sessionList.length > 0 && (
            <div className="flex items-center gap-1.5 pl-2 border-l border-slate-800">
              <span className="text-slate-500">Monitor:</span>
              <select
                value={activeConnId ?? ""}
                onChange={(e) => setSelectedMonitorConnection(e.target.value)}
                className="bg-obsidian-950 border border-slate-800 rounded px-1.5 py-0.5 text-[11px] text-slate-200"
              >
                {sessionList.map((s) => (
                  <option key={s.connectionId} value={s.connectionId}>
                    {s.profileName} ({s.hostname})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {activeConnId && !preferences.bottomPanelExpanded && (
            <div className="hidden sm:flex items-center gap-3 font-mono text-[11px] text-slate-400">
              <span>CPU {cpuPct}</span>
              <span>
                RAM {ramPct !== null ? `${ramPct}%` : "—"}
              </span>
              <span>
                DISK {diskPct !== null ? `${diskPct}%` : "—"}
              </span>
              <span>UP {formatUptime(metrics?.uptimeSecs)}</span>
            </div>
          )}

          <button
            type="button"
            disabled={!activeConnId}
            onClick={() =>
              void updatePreferences({
                bottomPanelExpanded: !preferences.bottomPanelExpanded,
              })
            }
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 disabled:opacity-40 disabled:pointer-events-none"
            title={
              activeConnId
                ? "Toggle Monitoring Telemetry Panel"
                : "Telemetry paused (no active SSH connection)"
            }
          >
            <span>{activeConnId ? "Telemetry" : "Telemetry (Idle)"}</span>
            {preferences.bottomPanelExpanded && activeConnId ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronUp className="w-3 h-3" />
            )}
          </button>
        </div>
      </div>
    </footer>
  );
};
