import { homedir } from "node:os";
import { join } from "node:path";
import {
  cliConnectionFromEnvironment,
  type AiConnection,
  type CliProvider,
} from "@pureportal/ai";
import type { CloudCliProvider } from "@machdoch/fleet-protocol/cloud-providers";

export const kitCliProviders = {
  "claude-code-cli": "claude",
  "codex-cli": "codex",
  "copilot-cli": "copilot",
} as const satisfies Record<CloudCliProvider, CliProvider>;

export function cliConnection(
  provider: CloudCliProvider,
  organizationId: string,
  providerId: string,
): AiConnection {
  return {
    ...cliConnectionFromEnvironment(kitCliProviders[provider]),
    home: join(
      process.env.MACHDOCH_CLOUD_CLI_HOME ||
        join(homedir(), ".machdoch-cloud", "cli"),
      organizationId,
      providerId,
    ),
  };
}
