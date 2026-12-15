import type { ConnectionScope, ConnectionTrust } from "@/api/client";

export const scopeLabels: Record<ConnectionScope, string> = {
  "mcp:read": "Read issues, projects, cycles, and tasks",
  "mcp:write": "Edit planning and comments",
  "mcp:execute": "Start and cancel AI tasks",
};

export function connectionTrust(trust: ConnectionTrust | null): string | null {
  if (!trust) return null;
  if (trust.kind === "verified") return trust.domain;
  if (trust.kind === "desktop") return "Desktop app on this device";
  return `Unverified app · ${trust.redirectHost}`;
}
