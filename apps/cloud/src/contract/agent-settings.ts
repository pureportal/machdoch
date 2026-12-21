import { id, operation } from "@pureportal/api";
import * as z from "zod";
import { allowedRepositoriesSchema } from "../lib/agent-personalization";

const TAG = "Agent settings";
const AREA = "agent";

const agentRepositories = z.object({
  repositoryIds: z
    .array(id)
    .describe("Repositories the Agent may work in. Empty allows all."),
});

export const agentSettingsContract = {
  getRepositories: operation({
    method: "GET",
    path: "/agent-repositories",
    operationId: "get_agent_repositories",
    summary: "Get your Agent's repositories",
    description: "Returns the repositories your Agent may work in.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(agentRepositories),
  updateRepositories: operation({
    method: "PUT",
    path: "/agent-repositories",
    operationId: "update_agent_repositories",
    summary: "Limit your Agent's repositories",
    description:
      "Replaces the repositories your Agent may work in. An empty list allows all connected repositories.",
    tag: TAG,
    area: AREA,
  })
    .input(allowedRepositoriesSchema)
    .output(agentRepositories),
};
