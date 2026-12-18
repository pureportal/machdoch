import type { AgentModelAdapter, ReasoningExecutionMode } from "./types.ts";
import { KitModelAdapter } from "./kit-model-adapter.ts";

export type ApiModelProvider = "openai" | "anthropic" | "google" | "langdock";
export interface ModelConnection {
  provider: ApiModelProvider;
  apiKey: string;
  model: string;
  reasoningMode?: ReasoningExecutionMode;
  baseUrl?: string;
  region?: "eu" | "us";
  allowPrivateNetwork?: boolean;
}

export function createModelAdapter(
  connection: ModelConnection,
): AgentModelAdapter {
  return new KitModelAdapter(connection);
}
