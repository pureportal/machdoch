import type { LocalModelEndpoint } from "@machdoch/model-runtime/connections";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import {
  isRunControlAvailable,
  sendRunControlRequest,
} from "./run-tool-definitions.js";

const LOCAL_MODEL_START_TIMEOUT_MS = 60 * 60_000;

export const LOCAL_MODEL_TOOLS: ReadonlySet<string> = new Set([
  "search_chat_history",
  "read_chat_history",
  "search_memory",
  "remember_session_memory",
  "remember_workspace_memory",
  "remember_global_memory",
  "read_managed_skill",
  "list_directory",
  "read_file",
  "search_workspace",
  "create_file",
  "replace_in_file",
  "get_git_status",
  "get_git_diff_summary",
  "run_shell_command",
  "start_detached_command",
  "fetch_url",
  "search_web",
  "mcp_search_tools",
  "mcp_inspect_tool",
  "mcp_call_readonly_tool",
  "mcp_call_tool",
]);

export const isLocalModelInstalled = (): boolean =>
  isRunControlAvailable() && process.env.MACHDOCH_LOCAL_MODEL === "1";

export const isProviderReachable = (
  config: Pick<RuntimeConfig, "offline" | "provider">,
): boolean => !config.offline || config.provider === "local";

export const openLocalModelEndpoint = async (
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<LocalModelEndpoint> => {
  const { origin, apiKey } = (await sendRunControlRequest(
    "localModel",
    workspaceRoot,
    { signal, timeoutMs: LOCAL_MODEL_START_TIMEOUT_MS },
  )) as { origin: string; apiKey: string };
  return { baseUrl: `${origin}/v1`, apiKey };
};
