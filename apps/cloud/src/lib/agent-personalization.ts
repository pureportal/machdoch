import { z } from "zod";
import { cloudId } from "./cloud-contract";

export const allowedRepositoriesSchema = z.strictObject({
  repositoryIds: z.array(cloudId).max(500),
});

export interface AgentModelPreference {
  providerId: string;
  model: string;
}

export function defaultAgentModel(
  providers: { id: string; models: string[] }[],
  preferred: AgentModelPreference | null | undefined,
): AgentModelPreference | null {
  if (
    preferred &&
    providers.some(
      (provider) =>
        provider.id === preferred.providerId &&
        provider.models.includes(preferred.model),
    )
  )
    return preferred;
  const provider = providers.find((entry) => entry.models.length);
  return provider
    ? { providerId: provider.id, model: provider.models[0]! }
    : null;
}
