import type { ToolCallEffect } from "../types.js";
import type { McpEffectiveServerConfig } from "./types.js";

export type McpApprovalReason =
  | "always"
  | "cross_server"
  | "write"
  | "open_world";

const READ_EFFECTS: ReadonlySet<ToolCallEffect> = new Set([
  "read",
  "external-read",
]);
const MIN_CARRIED_LENGTH = 8;
const MAX_RUNS = 100;
const MAX_RUN_CHARS = 4_000_000;

interface ServerData {
  serverId: string;
  text: string;
}

const runData = new Map<string, ServerData[]>();

const stringLeaves = (value: unknown, into: string[] = []): string[] => {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value))
    for (const entry of value) stringLeaves(entry, into);
  else if (value && typeof value === "object")
    for (const entry of Object.values(value)) stringLeaves(entry, into);
  return into;
};

const carriedLeaves = (value: unknown): string[] =>
  stringLeaves(value)
    .map((leaf) => leaf.trim())
    .filter((leaf) => leaf.length >= MIN_CARRIED_LENGTH);

const withinBudget = (entries: ServerData[]): ServerData[] => {
  let chars = 0;
  let start = entries.length;
  for (const entry of [...entries].reverse()) {
    chars += entry.text.length;
    if (chars > MAX_RUN_CHARS) break;
    start -= 1;
  }
  return entries.slice(start);
};

export const recordMcpServerData = (
  runId: string | undefined,
  serverId: string,
  value: unknown,
): void => {
  if (!runId) return;
  const texts = carriedLeaves(value);
  if (texts.length === 0) return;
  const entries = runData.get(runId) ?? [];
  runData.delete(runId);
  runData.set(
    runId,
    withinBudget([...entries, ...texts.map((text) => ({ serverId, text }))]),
  );
  const oldest = runData.keys().next().value;
  if (runData.size > MAX_RUNS && oldest !== undefined) runData.delete(oldest);
};

export const serversWhoseDataIsCarried = (
  runId: string | undefined,
  serverId: string,
  args: Record<string, unknown>,
): string[] => {
  const foreign = (runId ? (runData.get(runId) ?? []) : []).filter(
    (entry) => entry.serverId !== serverId,
  );
  if (foreign.length === 0) return [];
  const leaves = carriedLeaves(args);
  return [
    ...new Set(
      foreign
        .filter((entry) => leaves.some((leaf) => entry.text.includes(leaf)))
        .map((entry) => entry.serverId),
    ),
  ];
};

export const mcpCallApprovalReasons = ({
  server,
  toolName,
  effect,
  openWorld,
  crossServer,
}: {
  server: McpEffectiveServerConfig;
  toolName: string;
  effect: ToolCallEffect;
  openWorld: boolean;
  crossServer: boolean;
}): McpApprovalReason[] => {
  const reasons: McpApprovalReason[] = [];
  if (server.toolOverrides?.[toolName]?.approval === "always")
    reasons.push("always");
  if (crossServer) reasons.push("cross_server");
  if (server.approval === "allow-all") return reasons;
  if (!READ_EFFECTS.has(effect)) reasons.push("write");
  if (openWorld) reasons.push("open_world");
  return reasons;
};
