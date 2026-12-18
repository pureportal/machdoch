import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";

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
};
