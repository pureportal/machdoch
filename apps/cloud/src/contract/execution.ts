import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { artifactKinds } from "@machdoch/fleet-protocol/cloud-artifacts";
import {
  deliveryGateIds,
  deliveryStates,
} from "@machdoch/fleet-protocol/cloud-delivery";
import {
  executionCheckSchema,
  revisionChangeSchema,
  runActivityStatuses,
  runInputSchema,
  runStates,
} from "@machdoch/fleet-protocol/cloud-execution";
import { sandboxArtifactNames } from "@machdoch/fleet-protocol/cloud-sandbox";
import { cloudId } from "../lib/cloud-contract";
import { issueId, UNTRUSTED } from "./shared";

const PROFILES = { tag: "Execution profiles", area: "execution" } as const;
const RUNNERS = { tag: "Runners", area: "execution" } as const;
const RUNS = { tag: "Tasks", area: "execution" } as const;

const count = z.number().int();
const profileId = cloudId.describe(
  "Execution profile ID. Find profiles with list_execution_profiles.",
);
const runId = cloudId.describe("Task ID. Find tasks with list_runs.");
const workerId = cloudId.describe(
  "Runner ID. Find runners with list_execution_workers.",
);
const protocolValue = (values: string) =>
  z.string().max(40).describe(`One of ${values}.`);

const executionTarget = protocolValue("cloud, client-linux or client");
const clientAgent = protocolValue("machdoch, codex-cli or claude-cli");

const check = z.object({
  name: z.string(),
  command: z.string(),
  timeoutSeconds: count,
});

const executionProfile = z.object({
  id,
  teamId: id,
  projectId: id,
  revision: count,
  enabled: z.boolean(),
  name: z.string(),
  target: executionTarget,
  repository: z.string(),
  branch: z.string().optional(),
  workspacePath: z.string().optional(),
  autopilot: z.boolean(),
  maxDurationSeconds: count,
  maxTokens: count,
  requiredChecks: z.array(check),
  providerId: id.optional(),
  model: z.string().optional(),
  agent: clientAgent.optional(),
});

const profileDefinition = {
  name: z.string().trim().min(1).max(120),
  target: executionTarget,
  repository: z.string().max(2048),
  branch: z.string().max(255).optional(),
  workspacePath: z.string().max(1024).optional(),
  autopilot: z.boolean().optional(),
  maxDurationSeconds: z.number().int().min(60).max(86_400),
  maxTokens: z.number().int().min(1).max(10_000_000),
  requiredChecks: z.array(executionCheckSchema).max(30),
  providerId: cloudId
    .optional()
    .describe("Model provider for cloud and client-linux."),
  model: z.string().max(160).optional(),
  agent: clientAgent.optional().describe("Agent for client."),
};

const revisionRecord = z.object({
  revision: count,
  createdAt: z.iso.datetime(),
  reason: z.string().describe(UNTRUSTED),
  expectedEffect: z.string().describe(UNTRUSTED),
  executorChanged: z.boolean(),
  successDropped: z.boolean(),
  runs: count,
  succeededRuns: count,
  finishedRuns: count,
});

const worker = z.object({
  id,
  profileId: id,
  name: z.string(),
  enabled: z.boolean(),
  lastSeenAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime(),
  workspaceBinding: z
    .object({ workspaceId: id, name: z.string(), repository: z.string() })
    .nullable(),
  hosted: z
    .object({
      state: z.enum(["running", "stopped", "failed"]),
      error: z.string().nullable().describe(UNTRUSTED),
    })
    .nullable(),
});

const workerToken = z.object({
  id,
  token: z.string().describe("Shown once. The runner signs in with it."),
});

const run = z.object({
  id,
  teamId: id,
  projectId: id,
  issueId: id.nullable(),
  title: z.string().describe(UNTRUSTED),
  state: z.enum(runStates),
  revision: count,
  epoch: count,
  attemptId: id.nullable(),
  createdAt: z.iso.datetime(),
  deadlineAt: z.iso.datetime(),
  summary: z.string().nullable().describe(UNTRUSTED),
  cancelRequested: z.boolean(),
  deliverySummary: z
    .object({
      state: z.enum(deliveryStates),
      pullRequestNumber: count.nullable(),
    })
    .nullable(),
});

const changedFile = z.object({
  path: z.string(),
  previousPath: z.string().nullable(),
  status: z.enum(["added", "modified", "deleted", "renamed"]),
  additions: count,
  deletions: count,
  binary: z.boolean(),
});

const runDetail = run.extend({
  contextChanged: z.boolean(),
  baseCommit: z.string().nullable(),
  candidateCommit: z.string().nullable(),
  reviews: z.array(
    z.object({
      id,
      round: count,
      candidateCommit: z.string(),
      decision: z.enum(["approve", "request_changes"]),
      summary: z.string().describe(UNTRUSTED),
      findings: z.array(
        z.object({
          severity: z.enum(["blocking", "suggestion"]),
          file: z.string().nullable(),
          line: count.nullable(),
          title: z.string(),
          detail: z.string().describe(UNTRUSTED),
        }),
      ),
      gates: z.array(
        z.object({
          id: z.enum(deliveryGateIds),
          passed: z.boolean(),
          detail: z.string(),
          paths: z.array(z.string()),
        }),
      ),
      model: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
  delivery: z
    .object({
      kind: z.enum(["change", "check"]),
      state: z.enum(deliveryStates),
      branch: z.string(),
      baseBranch: z.string(),
      headSha: z.string(),
      pullRequestId: id.nullable(),
      pullRequestNumber: count.nullable(),
      pullRequestUrl: z.string().nullable(),
      autoMerge: z.boolean(),
      problems: count.nullable(),
      reason: z.string().nullable().describe(UNTRUSTED),
      updatedAt: z.iso.datetime(),
      mergedAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  changes: z.array(changedFile),
  reason: z.string().nullable(),
  manifest: z
    .looseObject({
      title: z.string(),
      objective: z.string().describe(UNTRUSTED),
      acceptanceCriteria: z.string().describe(UNTRUSTED),
    })
    .describe(
      "The task's frozen input, with its subject, profile, branch and model provider.",
    ),
  inputDigest: z.string(),
  attempts: z.array(
    z.object({
      id,
      workerId: id,
      workerName: z.string(),
      epoch: count,
      state: z.enum(["preparing", "running", "stopping", "suspect", "stopped"]),
      leaseExpiresAt: z.iso.datetime(),
    }),
  ),
  artifacts: z.array(
    z.object({
      id,
      attemptId: id,
      kind: z.enum(artifactKinds),
      name: z.string(),
      byteLength: count,
      sha256: z.string(),
      inputDigest: z.string(),
      candidateCommit: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
  timeline: z.array(
    z.object({
      id: z.string(),
      at: z.iso.datetime(),
      kind: z.enum(["state", "activity", "model"]),
      status: z.enum(runActivityStatuses),
      title: z.string().describe(UNTRUSTED),
      detail: z.string().describe(UNTRUSTED),
    }),
  ),
  usage: z.object({
    usedTokens: count,
    reservedTokens: count,
    requests: count,
  }),
});

const diffFile = changedFile.extend({
  hunks: z.array(
    z.object({
      header: z.string(),
      lines: z.array(
        z.object({
          kind: z.enum(["context", "addition", "deletion"]),
          text: z.string().describe(UNTRUSTED),
          oldLine: count.nullable(),
          newLine: count.nullable(),
        }),
      ),
    }),
  ),
});

export const executionContract = {
  listProfiles: operation({
    method: "GET",
    path: "/execution-profiles",
    operationId: "list_execution_profiles",
    summary: "List execution profiles",
    description:
      "Lists where tasks run for each project: repository, executor, model and limits. Pass a profile ID to create_run.",
    ...PROFILES,
    mcp: "tool",
    synonyms: ["ai setup", "executor"],
  })
    .input(
      z.object({
        projectId: cloudId
          .optional()
          .describe("Project ID. Find projects with list_projects."),
        ...cursorQuery,
      }),
    )
    .output(page(executionProfile)),
  getProfile: operation({
    method: "GET",
    path: "/execution-profiles/{profileId}",
    operationId: "get_execution_profile",
    summary: "Get an execution profile",
    description:
      "Returns an execution profile's repository, executor, model, limits and required checks.",
    ...PROFILES,
  })
    .input(z.object({ profileId }))
    .output(executionProfile),
  listProfileRevisions: operation({
    method: "GET",
    path: "/execution-profiles/{profileId}/revisions",
    operationId: "list_execution_profile_revisions",
    summary: "List profile revisions",
    description:
      "Lists the saved versions of an execution profile with the reason for each change and how tasks fared on it.",
    ...PROFILES,
  })
    .input(z.object({ profileId, ...cursorQuery }))
    .output(page(revisionRecord)),
  createProfile: operation({
    method: "POST",
    path: "/execution-profiles",
    operationId: "create_execution_profile",
    summary: "Set up AI for a project",
    description: "Creates an execution profile for a project.",
    ...PROFILES,
    mcp: "excluded",
    reason: "Execution profiles are set up in settings.",
    successStatus: 201,
  })
    .input(
      z.object({
        projectId: cloudId.describe(
          "Project ID. Find projects with list_projects.",
        ),
        ...profileDefinition,
      }),
    )
    .output(z.object({ id })),
  updateProfile: operation({
    method: "PATCH",
    path: "/execution-profiles/{profileId}",
    operationId: "update_execution_profile",
    summary: "Edit an execution profile",
    description:
      "Replaces an execution profile's definition and records the reason as a new revision.",
    ...PROFILES,
    mcp: "excluded",
    reason: "Execution profiles are set up in settings.",
  })
    .input(
      z.object({
        profileId,
        ...profileDefinition,
        enabled: z.boolean(),
        change: revisionChangeSchema.optional(),
      }),
    )
    .output(executionProfile),
  listWorkers: operation({
    method: "GET",
    path: "/execution-workers",
    operationId: "list_execution_workers",
    summary: "List runners",
    description:
      "Lists the runners of an execution profile with when each was last seen.",
    ...RUNNERS,
  })
    .input(z.object({ profileId, ...cursorQuery }))
    .output(page(worker)),
  registerWorker: operation({
    method: "POST",
    path: "/execution-workers",
    operationId: "register_execution_worker",
    summary: "Add a runner",
    description:
      "Registers a runner for an execution profile and returns its token once.",
    ...RUNNERS,
    mcp: "excluded",
    reason: "The response contains a runner token.",
    access: "session",
  })
    .input(z.object({ profileId, name: z.string().trim().min(1).max(120) }))
    .output(workerToken),
  rotateWorker: operation({
    method: "POST",
    path: "/execution-workers/{workerId}/rotate",
    operationId: "rotate_execution_worker",
    summary: "Replace a runner token",
    description:
      "Issues a new token for a runner. The old token stops working and tasks running on it fail.",
    ...RUNNERS,
    mcp: "excluded",
    reason: "The response contains a runner token.",
    access: "session",
  })
    .input(z.object({ workerId }))
    .output(workerToken),
  revokeWorker: operation({
    method: "POST",
    path: "/execution-workers/{workerId}/revoke",
    operationId: "revoke_execution_worker",
    summary: "Remove a runner",
    description: "Revokes a runner's token. Tasks running on it fail.",
    ...RUNNERS,
    destructive: true,
  })
    .input(z.object({ workerId }))
    .output(z.object({ id })),
  listRepositories: operation({
    method: "GET",
    path: "/execution-repositories",
    operationId: "list_execution_repositories",
    summary: "List repositories for tasks",
    description:
      "Lists the connected repositories an execution profile can use.",
    ...PROFILES,
  })
    .input(z.object(cursorQuery))
    .output(
      page(
        z.object({
          url: z.string(),
          fullName: z.string(),
          provider: z.enum(["github", "gitlab"]),
          defaultBranch: z.string(),
          private: z.boolean(),
        }),
      ),
    ),
  detectChecks: operation({
    method: "GET",
    path: "/execution-checks",
    operationId: "detect_execution_checks",
    summary: "Suggest required checks",
    description:
      "Reads a repository's build files and suggests the checks a task must pass.",
    ...PROFILES,
    openWorld: true,
  })
    .input(
      z.object({
        repository: z.string().max(500).describe("Repository URL."),
        branch: z.string().max(255).optional(),
      }),
    )
    .output(z.object({ checks: z.array(check) })),
  getSandbox: operation({
    method: "GET",
    path: "/execution-settings",
    operationId: "get_execution_settings",
    summary: "Get execution settings",
    description:
      "Returns where the cloud sandbox lives and what it is missing. The sandbox is null when this instance runs none.",
    ...PROFILES,
  })
    .input(z.object({}))
    .output(
      z.object({
        sandbox: z
          .object({
            directory: z.string(),
            missing: z.array(z.enum([...sandboxArtifactNames, "cgroup"])),
          })
          .nullable(),
      }),
    ),
  listRuns: operation({
    method: "GET",
    path: "/runs",
    operationId: "list_runs",
    summary: "List tasks",
    description:
      "Lists agent tasks, newest first. Pass issueId for the tasks of one issue.",
    ...RUNS,
    mcp: "tool",
    synonyms: ["agent runs", "jobs"],
  })
    .input(z.object({ issueId: issueId.optional(), ...cursorQuery }))
    .output(page(run)),
  getRun: operation({
    method: "GET",
    path: "/runs/{runId}",
    operationId: "get_run",
    summary: "Get a task",
    description:
      "Returns a task with its timeline, attempts, review, delivery, changed files and files it produced.",
    ...RUNS,
    mcp: "tool",
  })
    .input(z.object({ runId }))
    .output(runDetail),
  getRunChanges: operation({
    method: "GET",
    path: "/runs/{runId}/changes",
    operationId: "get_run_changes",
    summary: "Get a task's diff",
    description: "Returns the task's changes as a parsed unified diff.",
    ...RUNS,
  })
    .input(z.object({ runId }))
    .output(z.object({ files: z.array(diffFile), truncated: z.boolean() })),
  getArtifactPreview: operation({
    method: "GET",
    path: "/runs/{runId}/artifact-previews/{artifactId}",
    operationId: "get_run_artifact_preview",
    summary: "Preview a task file",
    description:
      "Returns the start of a text file a task produced, such as a log or check output.",
    ...RUNS,
  })
    .input(
      z.object({
        runId,
        artifactId: cloudId.describe("File ID from get_run."),
      }),
    )
    .output(
      z.object({
        text: z.string().describe(UNTRUSTED),
        truncated: z.boolean(),
      }),
    ),
  createRun: operation({
    method: "POST",
    path: "/runs",
    operationId: "create_run",
    summary: "Start a task",
    description:
      "Starts an agent task on an issue or project with an execution profile. The subject's revision guards against stale context.",
    ...RUNS,
    mcp: "tool",
    scope: "mcp:execute",
    successStatus: 201,
    synonyms: ["delegate", "assign to agent"],
  })
    .input(runInputSchema)
    .output(z.object({ id })),
  cancelRun: operation({
    method: "POST",
    path: "/runs/{runId}/cancel",
    operationId: "cancel_run",
    summary: "Stop a task",
    description: "Stops a task. Work it has not delivered is discarded.",
    ...RUNS,
    scope: "mcp:execute",
    destructive: true,
  })
    .input(z.object({ runId }))
    .output(z.object({ id })),
  mergeRun: operation({
    method: "POST",
    path: "/runs/{runId}/merge",
    operationId: "merge_run",
    summary: "Merge a task's pull request",
    description: "Merges the task's pull request once its checks pass.",
    ...RUNS,
    destructive: true,
    openWorld: true,
  })
    .input(z.object({ runId }))
    .output(z.object({ id })),
  publishRun: operation({
    method: "POST",
    path: "/runs/{runId}/publish",
    operationId: "publish_run",
    summary: "Retry a task's delivery",
    description:
      "Pushes the task's branch and opens or updates its pull request again.",
    ...RUNS,
    scope: "mcp:execute",
    openWorld: true,
  })
    .input(z.object({ runId }))
    .output(z.object({ id })),
};
