import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";
import {
  pipelineInputSchema,
  pipelineSources,
  pipelineTypes,
  pipelineUpdateSchema,
} from "../lib/cloud-release-pipeline-contract";
import { release } from "./releases";
import { issueId, queryFlag, teamId, UNTRUSTED } from "./shared";

const TAG = "Release pipelines";
const AREA = "releases";
const webhookSecret =
  "Returns the deployment webhook token, which is shown once in the browser.";

const pipelineId = cloudId.describe(
  "Pipeline ID. Find pipelines with list_release_pipelines.",
);
const releaseId = cloudId.describe(
  "Deployment release ID. Deployments are listed on get_release_pipeline.",
);
const count = z.number().int();
const timestamp = z.iso.datetime();

const pipelineSummary = z.object({
  id,
  name: z.string(),
  teams: z.array(z.object({ id, name: z.string(), key: z.string() })),
  repository: z.string().nullable(),
  type: z.enum(pipelineTypes),
  source: z.enum(pipelineSources),
  environments: z.array(z.string()),
  releaseCount: count,
  latestRelease: z
    .object({
      id,
      version: z.string(),
      environment: z.string(),
      deployedAt: timestamp,
    })
    .nullable(),
  archived: z.boolean(),
});

const deploymentSummary = z.object({
  id,
  version: z.string(),
  environment: z.string(),
  deployedAt: timestamp,
  fromSha: z.string().nullable(),
  toSha: z.string().nullable(),
  evidenceUrl: z.string().nullable(),
  issueCount: count,
});

const pipeline = pipelineSummary.extend({
  repositoryId: id.nullable(),
  paths: z.array(z.string()),
  revision: count,
  releases: z.array(deploymentSummary),
});

const pipelineWithToken = pipeline.extend({
  webhookToken: z.string().nullable(),
});

const deployment = deploymentSummary.extend({
  pipelineId: id,
  pipelineName: z.string(),
  issues: z.array(
    z.object({
      issueId: id,
      identifier: z.string(),
      title: z.string().describe(UNTRUSTED),
      state: z.string(),
      source: z.enum(["automatic", "manual"]),
      pullRequests: z.array(
        z.object({
          number: count,
          url: z.string(),
          title: z.string().describe(UNTRUSTED),
        }),
      ),
    }),
  ),
  notes: z.object({
    internal: z.string().describe(UNTRUSTED),
    external: z.string().describe(UNTRUSTED),
  }),
});

const releasePolicy = z.object({ teamId: id, completeOnRelease: z.boolean() });

const pipelineFields = z
  .object(pipelineUpdateSchema.shape)
  .omit({ revision: true })
  .partial();

export const releasePipelinesContract = {
  list: operation({
    method: "GET",
    path: "/release-pipelines",
    operationId: "list_release_pipelines",
    summary: "List release pipelines",
    description:
      "Lists the pipelines that record deployments and the issues each one shipped.",
    tag: TAG,
    area: AREA,
    synonyms: ["deployments", "environments"],
  })
    .input(
      z.object({
        query: z.string().max(100).optional().describe("Filters by name."),
        archived: queryFlag.optional(),
        ...cursorQuery,
      }),
    )
    .output(page(pipelineSummary)),
  get: operation({
    method: "GET",
    path: "/release-pipelines/{pipelineId}",
    operationId: "get_release_pipeline",
    summary: "Get a release pipeline",
    description: "Returns a pipeline and its recent deployments.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ pipelineId }))
    .output(pipeline),
  create: operation({
    method: "POST",
    path: "/release-pipelines",
    operationId: "create_release_pipeline",
    summary: "Create a release pipeline",
    description: "Starts recording deployments from a repository or a webhook.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: webhookSecret,
    access: "session",
  })
    .input(pipelineInputSchema)
    .output(pipelineWithToken),
  update: operation({
    method: "PATCH",
    path: "/release-pipelines/{pipelineId}",
    operationId: "update_release_pipeline",
    summary: "Edit a release pipeline",
    description:
      "Changes a pipeline's source, teams or environments. Fields you leave out keep their value.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: webhookSecret,
    access: "session",
  })
    .input(pipelineFields.extend({ pipelineId }))
    .output(pipelineWithToken),
  rotateWebhook: operation({
    method: "POST",
    path: "/release-pipelines/{pipelineId}/rotate-webhook",
    operationId: "rotate_release_pipeline_webhook",
    summary: "Create a new deployment webhook",
    description:
      "Replaces the pipeline's webhook token. The old token stops working.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: webhookSecret,
    access: "session",
  })
    .input(z.object({ pipelineId }))
    .output(z.object({ webhookToken: z.string().nullable() })),
  getDeployment: operation({
    method: "GET",
    path: "/pipeline-releases/{releaseId}",
    operationId: "get_pipeline_release",
    summary: "Get a deployment",
    description:
      "Returns a deployment with the issues it shipped and draft release notes.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ releaseId }))
    .output(deployment),
  addDeploymentIssue: operation({
    method: "POST",
    path: "/pipeline-releases/{releaseId}/issues",
    operationId: "add_pipeline_release_issue",
    summary: "Add an issue to a deployment",
    description: "Records that a deployment shipped an issue.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ releaseId, issueId }))
    .output(deployment),
  removeDeploymentIssue: operation({
    method: "DELETE",
    path: "/pipeline-releases/{releaseId}/issues/{issueId}",
    operationId: "remove_pipeline_release_issue",
    summary: "Remove an issue from a deployment",
    description: "Stops listing an issue as shipped by a deployment.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ releaseId, issueId }))
    .output(z.void()),
  announceDeployment: operation({
    method: "POST",
    path: "/pipeline-releases/{releaseId}/launch",
    operationId: "create_release_from_deployment",
    summary: "Announce a deployment",
    description:
      "Creates a product release with the issues a deployment shipped.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(
      z.object({
        releaseId,
        productId: cloudId.describe(
          "Product ID. Find products with list_products.",
        ),
      }),
    )
    .output(release),
  getPolicy: operation({
    method: "GET",
    path: "/teams/{teamId}/release-policy",
    operationId: "get_release_policy",
    summary: "Get a team's release policy",
    description: "Tells whether deployments complete the issues they ship.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId }))
    .output(releasePolicy),
  updatePolicy: operation({
    method: "PUT",
    path: "/teams/{teamId}/release-policy",
    operationId: "update_release_policy",
    summary: "Set a team's release policy",
    description: "Chooses whether deployments complete the issues they ship.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId, completeOnRelease: z.boolean() }))
    .output(releasePolicy),
};
