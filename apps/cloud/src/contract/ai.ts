import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";

export const aiModel = z.object({
  providerId: id,
  providerName: z.string(),
  model: z.string(),
});

export const aiContract = {
  listModels: operation({
    method: "GET",
    path: "/ai-models",
    operationId: "list_ai_models",
    summary: "List AI models",
    description:
      "Lists the models of the organization's enabled AI providers. Pass providerId and model to operations that start an agent.",
    tag: "AI",
    area: "ai",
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
    tag: "AI",
    area: "ai",
    synonyms: ["token usage", "quota"],
  })
    .input(
      z.object({
        providerId: cloudId.describe(
          "AI provider ID. Find providers with list_ai_models.",
        ),
      }),
    )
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
};
