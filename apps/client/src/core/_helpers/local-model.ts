import type { LocalModelEndpoint } from "@machdoch/model-runtime/connections";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import {
  isRunControlAvailable,
  sendRunControlRequest,
} from "./run-tool-definitions.js";

const LOCAL_MODEL_START_TIMEOUT_MS = 60 * 60_000;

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
