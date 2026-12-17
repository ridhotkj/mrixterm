export function formatBytes(bytes?: number | null, decimals = 1): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return "—";
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(Math.max(1, bytes)) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
}

export function formatRate(bytesPerSec?: number | null): string {
  if (bytesPerSec === null || bytesPerSec === undefined || Number.isNaN(bytesPerSec)) return "—";
  return `${formatBytes(bytesPerSec, 1)}/s`;
}

export function formatUptime(secs?: number | null): string {
  if (secs === null || secs === undefined) return "—";
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${secs % 60}s`;
}

export function formatUnixPerm(mode?: number | null, isDir?: boolean): string {
  if (mode === null || mode === undefined) return isDir ? "drwxr-xr-x" : "-rw-r--r--";
  const p = mode & 0o777;
  const prefix = isDir ? "d" : "-";
  const triad = (bits: number) =>
    `${bits & 4 ? "r" : "-"}${bits & 2 ? "w" : "-"}${bits & 1 ? "x" : "-"}`;
  return `${prefix}${triad((p >> 6) & 7)}${triad((p >> 3) & 7)}${triad(p & 7)}`;
}

export function formatOctalPerm(mode?: number | null): string {
  if (mode === null || mode === undefined) return "0644";
  return `0${(mode & 0o777).toString(8).padStart(3, "0")}`;
}

export function inferMonacoLanguage(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) return "dockerfile";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh") || lower === ".bashrc" || lower === ".profile") return "shell";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".xml") || lower.endsWith(".plist") || lower.endsWith(".svg")) return "xml";
  if (lower.endsWith(".ini") || lower.endsWith(".conf") || lower.endsWith(".cfg") || lower.endsWith(".service") || lower.endsWith(".env")) return "ini";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "javascript";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return "css";
  if (lower.endsWith(".sql")) return "sql";
  if (lower.endsWith(".md")) return "markdown";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".toml")) return "ini";
  return "plaintext";
}
