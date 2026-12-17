import React, { useEffect, useState } from "react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Info,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldQuestion,
  X,
} from "lucide-react";
import { api, isTauriRuntime } from "../lib/tauri";
import { useAppStore } from "../store/useAppStore";
import type { AuthMethod, ServerProfileInput } from "../types";

export const ModalsAndToasts: React.FC = () => {
  return (
    <>
      <ServerProfileModal />
      <HostKeyVerificationModal />
      <SecretPromptModal />
      <DestructiveConfirmModal />
      <ToastOverlay />
    </>
  );
};

const ServerProfileModal: React.FC = () => {
  const open = useAppStore((s) => s.profileModalOpen);
  const editing = useAppStore((s) => s.editingProfile);
  const groups = useAppStore((s) => s.groups);
  const closeProfileModal = useAppStore((s) => s.closeProfileModal);
  const refreshAllData = useAppStore((s) => s.refreshAllData);
  const addToast = useAppStore((s) => s.addToast);

  const [form, setForm] = useState<ServerProfileInput>({
    id: null,
    name: "",
    hostname: "",
    port: 22,
    username: "",
    authMethod: "password",
    password: "",
    privateKeyPath: "",
    passphrase: "",
    clearSavedSecret: false,
    groupId: null,
    isFavorite: false,
    timeoutSecs: 15,
    colorTag: "#38bdf8",
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (editing) {
      setForm({
        id: editing.id,
        name: editing.name,
        hostname: editing.hostname,
        port: editing.port,
        username: editing.username,
        authMethod: editing.authMethod,
        password: "",
        privateKeyPath: editing.privateKeyPath ?? "",
        passphrase: "",
        clearSavedSecret: false,
        groupId: editing.groupId ?? null,
        isFavorite: editing.isFavorite,
        timeoutSecs: editing.timeoutSecs,
        colorTag: editing.colorTag ?? "#38bdf8",
      });
    } else {
      setForm({
        id: null,
        name: "",
        hostname: "",
        port: 22,
        username: "",
        authMethod: "password",
        password: "",
        privateKeyPath: "",
        passphrase: "",
        clearSavedSecret: false,
        groupId: null,
        isFavorite: false,
        timeoutSecs: 15,
        colorTag: "#38bdf8",
      });
    }
  }, [editing, open]);

  if (!open) return null;

  const pickKeyFile = async () => {
    if (!isTauriRuntime()) return;
    const selected = await openFileDialog({
      multiple: false,
      directory: false,
      title: "Select OpenSSH Private Key",
    });
    if (typeof selected === "string") {
      setForm((f) => ({ ...f, privateKeyPath: selected }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.saveProfile({
        ...form,
        password: form.password ? form.password : null,
        passphrase: form.passphrase ? form.passphrase : null,
        privateKeyPath: form.privateKeyPath ? form.privateKeyPath : null,
      });
      await refreshAllData();
      closeProfileModal();
      addToast({
        kind: "success",
        title: editing ? "Server Profile Updated" : "Server Profile Created",
        message: `${form.username ? `${form.username}@` : ""}${form.hostname}:${form.port}`,
      });
    } catch (err) {
      addToast({
        kind: "error",
        title: "Failed to save profile",
        message: String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-lg bg-obsidian-900 border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <h2 className="text-sm font-bold text-slate-100">
            {editing ? "Edit SSH Server Profile" : "New SSH Server Profile"}
          </h2>
          <button
            type="button"
            onClick={closeProfileModal}
            className="text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs max-h-[75vh] overflow-y-auto">
          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-2 block text-slate-300">
              Profile Name *
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Prod Kubernetes Master"
                className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </label>
            <label className="block text-slate-300">
              Folder / Group
              <select
                value={form.groupId ?? ""}
                onChange={(e) =>
                  setForm({ ...form, groupId: e.target.value || null })
                }
                className="mt-1 w-full px-2.5 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100"
              >
                <option value="">None</option>
                {(() => {
                  const buildPath = (gId: string, depth = 0): string => {
                    if (depth > 8) return "";
                    const g = groups.find((x) => x.id === gId);
                    if (!g) return "";
                    return g.parentId
                      ? `${buildPath(g.parentId, depth + 1)} / ${g.name}`
                      : g.name;
                  };
                  return groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {buildPath(g.id)}
                    </option>
                  ));
                })()}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <label className="col-span-3 block text-slate-300">
              Hostname / IP Address (or user@pam-host) *
              <input
                type="text"
                required
                value={form.hostname}
                onChange={(e) => setForm({ ...form, hostname: e.target.value })}
                placeholder="192.168.1.50 or user@bastion.example.com"
                className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
              />
            </label>
            <label className="block text-slate-300">
              SSH Port *
              <input
                type="number"
                required
                min={1}
                max={65535}
                value={form.port}
                onChange={(e) =>
                  setForm({ ...form, port: Number(e.target.value) || 22 })
                }
                className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100 font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="block text-slate-300">
              Username (optional)
              <input
                type="text"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="Optional (for PAM/proxy)"
                className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100 font-mono"
              />
            </label>
            <label className="block text-slate-300">
              Timeout (sec)
              <input
                type="number"
                min={3}
                max={120}
                value={form.timeoutSecs}
                onChange={(e) =>
                  setForm({ ...form, timeoutSecs: Number(e.target.value) || 15 })
                }
                className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100"
              />
            </label>
            <label className="block text-slate-300">
              Color Tag
              <div className="mt-1 flex items-center gap-2">
                <input
                  type="color"
                  value={form.colorTag ?? "#38bdf8"}
                  onChange={(e) => setForm({ ...form, colorTag: e.target.value })}
                  className="h-8 w-12 rounded bg-obsidian-950 border border-slate-800 cursor-pointer"
                />
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isFavorite}
                    onChange={(e) =>
                      setForm({ ...form, isFavorite: e.target.checked })
                    }
                  />
                  Favorite
                </label>
              </div>
            </label>
          </div>

          {/* Authentication Method Selector */}
          <div className="pt-1">
            <span className="block text-slate-300 mb-1.5">Authentication Method</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ["password", "Password"],
                  ["privateKey", "Private Key (OpenSSH)"],
                  ["agent", "SSH Agent"],
                ] as [AuthMethod, string][]
              ).map(([method, label]) => (
                <button
                  key={method}
                  type="button"
                  onClick={() => setForm({ ...form, authMethod: method })}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition ${
                    form.authMethod === method
                      ? "bg-sky-500/20 border-sky-500 text-sky-300"
                      : "bg-obsidian-950 border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {form.authMethod === "password" && (
            <div className="space-y-1.5">
              <label className="block text-slate-300">
                Password (stored securely in OS Credential Manager, never in SQLite)
                <input
                  type="password"
                  value={form.password ?? ""}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder={
                    editing?.hasSavedSecret
                      ? "•••••••• (Leave blank to keep saved password, or enter new)"
                      : "Enter password (or leave blank to prompt on connect)"
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100"
                />
              </label>
              {editing?.hasSavedSecret && (
                <label className="flex items-center gap-2 text-[11px] text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.clearSavedSecret)}
                    onChange={(e) =>
                      setForm({ ...form, clearSavedSecret: e.target.checked })
                    }
                  />
                  Remove saved password from OS Credential Manager
                </label>
              )}
            </div>
          )}

          {form.authMethod === "privateKey" && (
            <div className="space-y-3">
              <div>
                <span className="block text-slate-300 mb-1">
                  Private Key Path (Ed25519 / RSA / ECDSA)
                </span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={form.privateKeyPath ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, privateKeyPath: e.target.value })
                    }
                    placeholder="C:\Users\you\.ssh\id_ed25519"
                    className="flex-1 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void pickKeyFile()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Browse
                  </button>
                </div>
              </div>

              <label className="block text-slate-300">
                Key Passphrase (optional — stored in OS Credential Manager)
                <input
                  type="password"
                  value={form.passphrase ?? ""}
                  onChange={(e) =>
                    setForm({ ...form, passphrase: e.target.value })
                  }
                  placeholder={
                    editing?.hasSavedSecret
                      ? "•••••••• (Leave blank to keep saved passphrase)"
                      : "Leave empty if key is unencrypted"
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-100"
                />
              </label>
            </div>
          )}

          {form.authMethod === "agent" && (
            <div className="p-3 rounded-lg bg-obsidian-950 border border-slate-800 text-slate-400">
              Uses active keys loaded in Windows OpenSSH Authentication Agent (
              <code className="text-sky-300">\\.\pipe\openssh-ssh-agent</code>) or
              Pageant / <code className="text-sky-300">SSH_AUTH_SOCK</code>.
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-obsidian-950/60 border-t border-slate-800">
          <button
            type="button"
            onClick={closeProfileModal}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 text-xs font-bold"
          >
            {saving ? "Saving..." : editing ? "Save Changes" : "Create Profile"}
          </button>
        </div>
      </form>
    </div>
  );
};

const HostKeyVerificationModal: React.FC = () => {
  const prompts = useAppStore((s) => s.hostKeyPrompts);
  const resolveHostKeyPrompt = useAppStore((s) => s.resolveHostKeyPrompt);

  const current = prompts[0];
  if (!current) return null;

  const isChanged = current.status === "changed";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <div
        className={`w-full max-w-md rounded-xl border shadow-2xl overflow-hidden bg-obsidian-900 ${
          isChanged ? "border-rose-500" : "border-amber-500/70"
        }`}
      >
        <div
          className={`flex items-center gap-2.5 px-5 py-3.5 border-b ${
            isChanged
              ? "bg-rose-950/60 border-rose-500/40 text-rose-200"
              : "bg-amber-950/40 border-amber-500/30 text-amber-200"
          }`}
        >
          {isChanged ? (
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
          ) : (
            <ShieldQuestion className="w-5 h-5 text-amber-400 shrink-0" />
          )}
          <h3 className="text-sm font-bold">
            {isChanged
              ? "WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!"
              : "Verify Unknown SSH Host Key"}
          </h3>
        </div>

        <div className="p-5 space-y-3 text-xs text-slate-300">
          {isChanged ? (
            <p className="text-rose-300 font-medium leading-relaxed">
              The host key presented by{" "}
              <span className="font-mono font-bold text-white">
                {current.hostname}:{current.port}
              </span>{" "}
              does NOT match the trusted key in known_hosts. This could indicate a
              Man-in-the-Middle (MITM) attack or a reinstalled server OS.
            </p>
          ) : (
            <p className="leading-relaxed">
              The authenticity of host{" "}
              <span className="font-mono font-semibold text-white">
                {current.hostname}:{current.port}
              </span>{" "}
              cannot be established yet. Verify the fingerprint below before trusting.
            </p>
          )}

          <div className="p-3 rounded-lg bg-obsidian-950 border border-slate-800 space-y-1.5 font-mono text-[11px]">
            <div>
              <span className="text-slate-500">Algorithm: </span>
              <span className="text-sky-300">{current.keyType}</span>
            </div>
            <div className="break-all">
              <span className="text-slate-500">Fingerprint: </span>
              <span className="text-emerald-300">{current.fingerprint}</span>
            </div>
            {current.previousFingerprint && (
              <div className="break-all pt-1 border-t border-slate-800">
                <span className="text-rose-400">Previous Trusted: </span>
                <span className="text-slate-400">{current.previousFingerprint}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-obsidian-950/70 border-t border-slate-800">
          <button
            type="button"
            onClick={() => void resolveHostKeyPrompt(current.requestId, false)}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold"
          >
            Reject & Abort
          </button>
          <button
            type="button"
            onClick={() => void resolveHostKeyPrompt(current.requestId, true)}
            className={`px-4 py-2 rounded-lg text-xs font-bold ${
              isChanged
                ? "bg-rose-600 hover:bg-rose-500 text-white"
                : "bg-sky-500 hover:bg-sky-400 text-slate-950"
            }`}
          >
            {isChanged ? "Update Key & Connect Anyway" : "Trust & Save Host Key"}
          </button>
        </div>
      </div>
    </div>
  );
};

const SecretPromptModal: React.FC = () => {
  const prompt = useAppStore((s) => s.secretPrompt);
  const setSecretPrompt = useAppStore((s) => s.setSecretPrompt);
  const [secret, setSecret] = useState("");

  useEffect(() => {
    setSecret("");
  }, [prompt]);

  if (!prompt) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void prompt.onSubmit(secret);
        }}
        className="w-full max-w-sm bg-obsidian-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-800">
          {prompt.mode === "password" ? (
            <Lock className="w-4 h-4 text-sky-400" />
          ) : (
            <KeyRound className="w-4 h-4 text-sky-400" />
          )}
          <h3 className="text-xs font-bold text-slate-100">
            {prompt.mode === "password"
              ? `Password for ${prompt.profile.username ? `${prompt.profile.username}@` : ""}${prompt.profile.hostname}`
              : `Key Passphrase for ${prompt.profile.name}`}
          </h3>
        </div>
        <div className="p-4">
          <input
            type="password"
            autoFocus
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={
              prompt.mode === "password"
                ? "Enter SSH password (or leave blank for PAM prompt)..."
                : "Enter key passphrase..."
            }
            className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
          />
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 bg-obsidian-950/60 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setSecretPrompt(null)}
            className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs"
          >
            Connect
          </button>
        </div>
      </form>
    </div>
  );
};

const DestructiveConfirmModal: React.FC = () => {
  const prompt = useAppStore((s) => s.destructivePrompt);
  const setDestructivePrompt = useAppStore((s) => s.setDestructivePrompt);

  if (!prompt) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-obsidian-900 border border-rose-500/80 rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-5 py-3.5 bg-rose-950/50 border-b border-rose-500/40">
          <AlertOctagon className="w-5 h-5 text-rose-400 shrink-0" />
          <h3 className="text-sm font-bold text-rose-100">{prompt.title}</h3>
        </div>
        <div className="p-5 space-y-3 text-xs text-slate-300">
          <p>
            Safety guard intercepted a potentially destructive operation targeting{" "}
            <span className="font-bold text-amber-300">
              {prompt.targetCount} server terminal(s)
            </span>
            :
          </p>
          <div className="text-[11px] text-rose-300 font-medium">
            Reason: {prompt.reason}
          </div>
          <pre className="p-3 rounded-lg bg-obsidian-950 border border-slate-800 text-rose-200 font-mono text-xs overflow-x-auto">
            {prompt.command}
          </pre>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3.5 bg-obsidian-950/70 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setDestructivePrompt(null)}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
          >
            Cancel Execution
          </button>
          <button
            type="button"
            onClick={() => void prompt.onConfirm()}
            className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
          >
            Execute Anyway
          </button>
        </div>
      </div>
    </div>
  );
};

const ToastOverlay: React.FC = () => {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-12 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 p-3 rounded-lg border shadow-xl bg-obsidian-850/95 backdrop-blur-md text-xs ${
            t.kind === "error"
              ? "border-rose-500/60 text-rose-100"
              : t.kind === "warning"
              ? "border-amber-500/60 text-amber-100"
              : t.kind === "success"
              ? "border-emerald-500/60 text-emerald-100"
              : "border-sky-500/60 text-slate-100"
          }`}
        >
          {t.kind === "error" && (
            <AlertOctagon className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          {t.kind === "warning" && (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          )}
          {t.kind === "success" && (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          )}
          {t.kind === "info" && (
            <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <div className="font-semibold">{t.title}</div>
            {t.message && (
              <div className="text-[11px] text-slate-300 mt-0.5 break-words">
                {t.message}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="text-slate-400 hover:text-slate-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
