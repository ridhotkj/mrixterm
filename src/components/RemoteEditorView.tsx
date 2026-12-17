import React, { useState } from "react";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import { Save, ShieldCheck } from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import type { OpenEditorDocument } from "../types";

// Configure Monaco to load locally from node_modules instead of an external CDN!
loader.config({ monaco });

interface RemoteEditorViewProps {
  tabId: string;
  doc: OpenEditorDocument;
}

const LANGUAGES = [
  "plaintext",
  "shell",
  "yaml",
  "json",
  "ini",
  "xml",
  "javascript",
  "typescript",
  "python",
  "html",
  "css",
  "sql",
  "markdown",
  "dockerfile",
  "rust",
];

export const RemoteEditorView: React.FC<RemoteEditorViewProps> = ({
  tabId,
  doc,
}) => {
  const updateEditorContent = useAppStore((s) => s.updateEditorContent);
  const saveEditorTab = useAppStore((s) => s.saveEditorTab);
  const preferences = useAppStore((s) => s.preferences);

  const [language, setLanguage] = useState(doc.language);
  const isDirty = doc.content !== doc.originalContent;

  return (
    <div className="flex flex-col w-full h-full bg-obsidian-950 overflow-hidden">
      {/* Editor Toolbar */}
      <div className="flex items-center justify-between px-4 h-10 bg-obsidian-900 border-b border-slate-800 text-xs select-none shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 font-semibold">
            {doc.profileName}
          </span>
          <span className="font-mono text-slate-200 truncate">{doc.remotePath}</span>
          {isDirty ? (
            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[11px] font-medium">
              Unsaved Changes
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">
              {doc.lastSavedAt ? `Saved at ${doc.lastSavedAt}` : "Synced"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {preferences.createRemoteBackupOnSave && (
            <span
              className="hidden md:inline-flex items-center gap-1 text-[11px] text-emerald-400/90"
              title="Creates temporary .mrixterm.bak before overwriting remote file"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Auto-Backup (.bak)
            </span>
          )}

          <span className="px-1.5 py-0.5 rounded bg-obsidian-950 border border-slate-800 font-mono text-[11px] text-slate-400 uppercase">
            {doc.lineEnding}
          </span>

          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="px-2 py-1 rounded bg-obsidian-950 border border-slate-800 text-slate-200 text-xs"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={doc.isSaving || !isDirty}
            onClick={() => void saveEditorTab(tabId)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-bold text-xs transition"
          >
            <Save className="w-3.5 h-3.5" />
            {doc.isSaving ? "Saving..." : "Save to Server (Ctrl+S)"}
          </button>
        </div>
      </div>

      {/* Monaco Editor Canvas */}
      <div
        className="flex-1 min-h-0"
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            void saveEditorTab(tabId);
          }
        }}
      >
        <Editor
          height="100%"
          theme="vs-dark"
          language={language}
          value={doc.content}
          onChange={(val) => updateEditorContent(tabId, val ?? "")}
          options={{
            fontSize: preferences.terminalFontSize,
            fontFamily: preferences.terminalFontFamily,
            minimap: { enabled: true },
            lineNumbers: "on",
            scrollBeyondLastLine: false,
            automaticLayout: true,
            wordWrap: "off",
            renderWhitespace: "selection",
          }}
        />
      </div>
    </div>
  );
};
