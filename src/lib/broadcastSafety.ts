const DESTRUCTIVE_PATTERNS: { pattern: RegExp; reason: string }[] = [
  { pattern: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--no-preserve-root)\b/i, reason: "Recursive forced file deletion (rm -rf)" },
  { pattern: /\b(mkfs|fdisk|parted|wipefs)\b/i, reason: "Filesystem or partition formatting tool" },
  { pattern: /\bdd\s+.*\bof=\/dev\//i, reason: "Direct raw block device write (dd)" },
  { pattern: /\b(shutdown|reboot|poweroff|halt|init\s+[06])\b/i, reason: "System power/reboot operation" },
  { pattern: /\bsystemctl\s+(stop|disable|mask)\s+(sshd|ssh|networking|NetworkManager|firewalld)\b/i, reason: "Stopping critical SSH or network service" },
  { pattern: /\b(iptables\s+-F|ufw\s+disable|nft\s+flush\s+ruleset)\b/i, reason: "Flushing or disabling firewall rules" },
  { pattern: /\b(DROP\s+DATABASE|DROP\s+TABLE|TRUNCATE\s+TABLE)\b/i, reason: "Destructive SQL DDL statement" },
  { pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: "Fork bomb detected" },
  { pattern: /\bchmod\s+-R\s+777\s+\/(\s|$)/, reason: "Recursive world-writable root permission change" },
];

export interface DestructiveCheckResult {
  isDestructive: boolean;
  reason?: string;
}

export function detectDestructiveCommand(commandText: string): DestructiveCheckResult {
  const trimmed = commandText.trim();
  if (!trimmed) return { isDestructive: false };

  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return {
        isDestructive: true,
        reason: rule.reason,
      };
    }
  }
  return { isDestructive: false };
}
