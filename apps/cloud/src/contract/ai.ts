import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import {
  cliLoginCodeSchema,
  cliLoginStates,
  cloudProviderKinds,
  providerConfigurationSchema,
  providerUpdateSchema,
} from "@machdoch/fleet-protocol/cloud-providers";
import { cloudId } from "../lib/cloud-contract";

const TAG = "AI";
const AREA = "ai";

const settingsOnly = {
  tag: TAG,
  area: AREA,
  mcp: "excluded",
  reason: "AI providers, their keys and CLI sign-ins are managed in settings.",
  access: "session",
} as const;

const providerId = cloudId.describe(
  "AI provider ID. Find providers with list_ai_models.",
);
const providerKind = z
  .string()
  .max(40)
  .describe(`One of ${cloudProviderKinds.join(", ")}.`);
const region = z.enum(["eu", "us"]).nullable();

export const aiModel = z.object({
  providerId: id,
  providerName: z.string(),
  model: z.string(),
});

const aiProvider = z.object({
  id,
  name: z.string(),
  provider: providerKind,
  region,
  models: z.array(z.string()),
  maxOutputTokens: z.number().int(),
  dailyTokenBudget: z.number().int(),
  maxConcurrentRequests: z.number().int(),
  revision: z.number().int(),
  inferenceRevision: z.number().int(),
  enabled: z.boolean(),
});

const aiProviderSettings = z.object({
  providers: z.array(aiProvider),
  credentialStorageAvailable: z.boolean(),
  cliAvailable: z.boolean(),
});

const cliLogin = z.object({
  state: z.enum(cliLoginStates),
  account: z.string().nullable(),
  url: z.string().nullable(),
  code: z.string().nullable(),
  acceptsCode: z.boolean(),
  message: z.string().nullable(),
});

const createdProvider = z.object({ id });

export const aiContract = {
  listModels: operation({
    method: "GET",
    path: "/ai-models",
    operationId: "list_ai_models",
    summary: "List AI models",
    description:
      "Lists the models of the organization's enabled AI providers. Pass providerId and model to operations that start an agent.",
    tag: TAG,
    area: AREA,
    synonyms: ["llm", "agent model"],
  })
    .input(z.object(cursorQuery))
    .output(page(aiModel)),
  getBudget: operation({
    method: "GET",
    path: "/inference-budgets/{providerId}",
    operationId: "get_inference_budget",
    summary: "Get an AI provider's token usage",
    description:
      "Returns today's used and reserved tokens, the daily token budget and the request slots of an AI provider.",
    tag: TAG,
    area: AREA,
    synonyms: ["token usage", "quota"],
  })
    .input(z.object({ providerId }))
    .output(
      z.object({
        providerId: id,
        budgetDay: z.iso.date(),
        usedTokens: z.number().int(),
        reservedTokens: z.number().int(),
        dailyTokenBudget: z.number().int(),
        activeRequests: z.number().int(),
        maxConcurrentRequests: z.number().int(),
      }),
    ),
  getProviders: operation({
    method: "GET",
    path: "/ai-providers",
    operationId: "get_ai_providers",
    summary: "Get AI providers",
    description:
      "Returns the organization's AI providers. view=manage includes disabled providers. Keys are never returned.",
    ...settingsOnly,
  })
    .input(z.object({ view: z.enum(["manage"]).optional() }))
    .output(aiProviderSettings),
  createProvider: operation({
    method: "POST",
    path: "/ai-providers",
    operationId: "create_ai_provider",
    summary: "Add an AI provider",
    description:
      "Adds an API provider with its key, or a CLI provider that signs in afterwards.",
    successStatus: 201,
    ...settingsOnly,
  })
    .input(
      providerConfigurationSchema.extend({
        provider: providerKind,
        region,
        apiKey: z.string().trim().max(8192),
      }),
    )
    .output(createdProvider),
  updateProvider: operation({
    method: "PATCH",
    path: "/ai-providers/{providerId}",
    operationId: "update_ai_provider",
    summary: "Update an AI provider",
    description:
      "Changes an AI provider. Leave out apiKey to keep the stored key. Changing access stops active AI work that uses the provider.",
    ...settingsOnly,
  })
    .input(providerUpdateSchema.omit({ revision: true }).extend({ providerId }))
    .output(createdProvider),
  getProviderLogin: operation({
    method: "GET",
    path: "/ai-provider-logins/{providerId}",
    operationId: "get_ai_provider_login",
    summary: "Get a CLI provider's sign-in",
    description: "Returns whether a CLI provider is signed in.",
    ...settingsOnly,
  })
    .input(z.object({ providerId }))
    .output(cliLogin),
  startProviderLogin: operation({
    method: "POST",
    path: "/ai-provider-logins/{providerId}",
    operationId: "start_ai_provider_login",
    summary: "Start a CLI provider's sign-in",
    description:
      "Starts the CLI's own sign-in on the server and returns its sign-in page and code.",
    ...settingsOnly,
  })
    .input(z.object({ providerId }))
    .output(cliLogin),
  submitProviderLoginCode: operation({
    method: "POST",
    path: "/ai-provider-logins/{providerId}/code",
    operationId: "submit_ai_provider_login_code",
    summary: "Enter a CLI sign-in code",
    description: "Passes the code shown after signing in to the waiting CLI.",
    ...settingsOnly,
  })
    .input(cliLoginCodeSchema.extend({ providerId }))
    .output(cliLogin),
  cancelProviderLogin: operation({
    method: "POST",
    path: "/ai-provider-logins/{providerId}/cancel",
    operationId: "cancel_ai_provider_login",
    summary: "Cancel a CLI sign-in",
    description: "Stops a waiting CLI sign-in.",
    ...settingsOnly,
  })
    .input(z.object({ providerId }))
    .output(cliLogin),
};
