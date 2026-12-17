import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import {
  issueInputSchema,
  issuePriorities,
  issueSorts,
  issueStates,
  issueStatusReferenceSchema,
} from "../lib/cloud-contract";
import {
  issueChangeFields,
  singleStatusChange,
  textChanges,
} from "../lib/cloud-issue-changes-contract";
import { labelColors } from "../lib/cloud-label-contract";
import { relationKinds } from "../lib/cloud-relation-contract";
import { pullRequestStages } from "../lib/git-automation";
import { issueScopes } from "../lib/issue-scopes";
import { issueId, queryFlag, teamId, UNTRUSTED } from "./shared";

const TAG = "Issues";
const AREA = "issues";

const statusReference = z.object({ id, revision: z.number().int() });

const issueFields = {
  teamId: id,
  identifier: z.string().max(20),
  status: statusReference,
  statusName: z.string(),
  state: z.enum(issueStates),
  priority: z.enum(issuePriorities),
  projectId: id.nullable(),
  milestoneId: id.nullable(),
  cycleId: id.nullable(),
  assigneeId: id.nullable(),
  aiAssigned: z.boolean(),
  estimate: z.string().nullable(),
  estimatePoints: z.number().nullable(),
  dueOn: z.iso.date().nullable(),
  archived: z.boolean(),
  revision: z.number().int(),
};

export const issue = entity({
  ...issueFields,
  description: z.string().describe(UNTRUSTED),
  acceptanceCriteria: z.string().describe(UNTRUSTED),
});

export const issueSummary = entity({
  ...issueFields,
  labels: z.array(
    z.object({ id, name: z.string(), color: z.enum(labelColors) }),
  ),
  activeRun: z.object({ id, state: z.string() }).nullable(),
  parent: z
    .object({ id, identifier: z.string(), title: z.string() })
    .nullable(),
  pullRequest: z
    .object({
      stage: z.enum(pullRequestStages),
      reference: z.string(),
      count: z.number().int(),
    })
    .nullable(),
  slaDueAt: z.iso.datetime().nullable(),
  requestCount: z.number().int(),
});

const triageIssue = issueSummary.extend({
  description: z.string().describe(UNTRUSTED),
  creator: z.string().nullable(),
});

const historyEntry = z.object({
  revision: z.number().int(),
  actor: z.string(),
  automated: z.boolean(),
  statusName: z.string(),
  snapshot: z
    .looseObject({
      title: z.string(),
      description: z.string().describe(UNTRUSTED),
      acceptanceCriteria: z.string().describe(UNTRUSTED),
      priority: z.enum(issuePriorities),
      assigneeId: id.nullable(),
      estimate: z.string().nullable(),
      projectId: id.nullable(),
      cycleId: id.nullable(),
      dueOn: z.iso.date().nullable(),
      archived: z.boolean(),
    })
    .partial(),
  createdAt: z.iso.datetime(),
});

const relation = z.object({
  id,
  kind: z.enum(relationKinds),
  actor: z.string(),
  createdAt: z.iso.datetime(),
  issue: z.object({
    id,
    identifier: z.string(),
    title: z.string(),
    state: z.enum(issueStates),
    statusName: z.string(),
    archived: z.boolean(),
    revision: z.number().int(),
  }),
});

const subscription = z.object({
  subscribed: z.boolean(),
  subscribers: z.array(z.object({ id, name: z.string() })),
});

const sortPattern = new RegExp(`^-?(${issueSorts.join("|")})$`);

const changeRequired = (changes: Record<string, unknown>) =>
  Object.entries(changes).some(
    ([name, value]) => name !== "issueId" && value !== undefined,
  );

export const issuesContract = {
  search: operation({
    method: "GET",
    path: "/issues",
    operationId: "search_issues",
    summary: "Search issues",
    description:
      "Finds issues by text, team, scope and filters, newest activity first unless sort says otherwise. query matches titles, identifiers such as PLAT-12 and descriptions. filter takes the encoded filter of the issue list, for example status:<statusId>;!assignee:me;priority:urgent,high.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["find tickets", "list issues", "backlog", "my issues"],
  })
    .input(
      z.object({
        teamId: teamId.optional(),
        scope: z
          .enum(Object.keys(issueScopes) as [keyof typeof issueScopes])
          .optional()
          .describe(
            "active: ready, in progress, blocked or in review. mine: assigned to the user and not done.",
          ),
        filter: z.string().max(4000).optional(),
        query: z.string().max(200).optional(),
        archived: queryFlag.optional(),
        sort: z
          .string()
          .max(20)
          .regex(sortPattern)
          .optional()
          .describe(
            `One of ${issueSorts.join(", ")}; prefix with - to reverse the default order.`,
          ),
        ...cursorQuery,
      }),
    )
    .output(page(issueSummary)),
  get: operation({
    method: "GET",
    path: "/issues/{issueId}",
    operationId: "get_issue",
    summary: "Get an issue",
    description:
      "Reads one issue with its description and acceptance criteria. Accepts an ID or an identifier such as PLAT-12.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
  })
    .input(
      z.object({
        issueId: z
          .string()
          .min(1)
          .max(64)
          .describe("Issue ID or identifier such as PLAT-12."),
      }),
    )
    .output(issue),
  create: operation({
    method: "POST",
    path: "/issues",
    operationId: "create_issue",
    summary: "Create an issue",
    description:
      "Creates an issue in a team. Leave status out to use the team's default status. Pass parentId to create a sub-issue. Assigning to AI needs a project with AI set up.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    successStatus: 201,
    synonyms: ["new ticket", "file a bug", "add task"],
  })
    .input(
      issueInputSchema.extend({
        parentId: id
          .optional()
          .describe("Parent issue ID when creating a sub-issue."),
      }),
    )
    .output(issue),
  update: operation({
    method: "PATCH",
    path: "/issues/{issueId}",
    operationId: "update_issue",
    summary: "Update an issue",
    description:
      "Changes the given fields of an issue. Use statusCategory to move it to the team's status for that category, or status with an ID and revision from get_team_workflow.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["close issue", "assign issue", "move ticket", "edit issue"],
  })
    .input(
      z
        .object({ issueId, ...issueChangeFields.shape })
        .refine(changeRequired, "Choose a change.")
        .refine(singleStatusChange.check, singleStatusChange.message),
    )
    .output(issue),
  updateMany: operation({
    method: "POST",
    path: "/issues/batch",
    operationId: "update_issues",
    summary: "Update many issues",
    description:
      "Applies the same change to up to 100 issues at once, for example a status, assignee, cycle or priority. Titles and descriptions change one issue at a time with update_issue.",
    tag: TAG,
    area: AREA,
    synonyms: ["bulk edit", "move issues"],
  })
    .input(
      z.object({
        issueIds: z
          .array(id)
          .min(1)
          .max(100)
          .refine(
            (ids) => new Set(ids).size === ids.length,
            "Choose each issue once.",
          ),
        changes: issueChangeFields
          .refine(
            (changes) => Object.keys(changes).length > 0,
            "Choose a change.",
          )
          .refine(singleStatusChange.check, singleStatusChange.message)
          .refine(
            (changes) =>
              textChanges.every((name) => changes[name] === undefined),
            "Change titles and descriptions one issue at a time.",
          ),
      }),
    )
    .output(
      z.object({
        updated: z.array(z.object({ id, revision: z.number().int() })),
      }),
    ),
  listHistory: operation({
    method: "GET",
    path: "/issues/{issueId}/history",
    operationId: "list_issue_history",
    summary: "List an issue's history",
    description:
      "Lists the last 100 revisions of an issue, newest first, each with who changed it and the issue as it was.",
    tag: TAG,
    area: AREA,
    synonyms: ["changelog", "audit trail"],
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(historyEntry)),
  listTriage: operation({
    method: "GET",
    path: "/triage-issues",
    operationId: "list_triage_issues",
    summary: "List issues waiting for triage",
    description:
      "Lists new issues in the Triage status, oldest first, optionally for one team.",
    tag: TAG,
    area: AREA,
    synonyms: ["inbox of new issues", "intake"],
  })
    .input(z.object({ teamId: teamId.optional(), ...cursorQuery }))
    .output(page(triageIssue)),
  countTriage: operation({
    method: "GET",
    path: "/triage-counts",
    operationId: "get_triage_counts",
    summary: "Count issues waiting for triage",
    description: "Counts the issues waiting for triage per team.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(
      z.object({
        teams: z.array(z.object({ teamId: id, count: z.number().int() })),
      }),
    ),
  acceptTriage: operation({
    method: "POST",
    path: "/issues/{issueId}/accept",
    operationId: "accept_issue",
    summary: "Accept a triaged issue",
    description:
      "Moves an issue out of triage into the given status, or the team's default status.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        issueId,
        status: issueStatusReferenceSchema.nullable().default(null),
      }),
    )
    .output(issue),
  declineTriage: operation({
    method: "POST",
    path: "/issues/{issueId}/decline",
    operationId: "decline_issue",
    summary: "Decline a triaged issue",
    description:
      "Cancels an issue in triage. The reason is added as a comment.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({ issueId, reason: z.string().trim().max(20_000).default("") }),
    )
    .output(issue),
  markDuplicate: operation({
    method: "POST",
    path: "/issues/{issueId}/mark-duplicate",
    operationId: "mark_issue_duplicate",
    summary: "Mark a triaged issue as a duplicate",
    description:
      "Cancels an issue in triage as a duplicate of another issue and links the two.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId, duplicateOfId: id }))
    .output(issue),
  listRelations: operation({
    method: "GET",
    path: "/issues/{issueId}/relations",
    operationId: "list_issue_relations",
    summary: "List an issue's relations",
    description:
      "Lists parent, sub-issue, blocking, related and duplicate links of an issue.",
    tag: TAG,
    area: AREA,
    synonyms: ["dependencies", "sub-issues", "linked issues"],
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(relation)),
  addRelation: operation({
    method: "POST",
    path: "/issues/{issueId}/relations",
    operationId: "add_issue_relation",
    summary: "Link two issues",
    description:
      "Links an issue to another one: parent, child, blocks, blocked_by, related, duplicate_of or duplicated_by.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    synonyms: ["block issue", "relate issues"],
  })
    .input(z.object({ issueId, kind: z.enum(relationKinds), targetId: id }))
    .output(relation),
  removeRelation: operation({
    method: "DELETE",
    path: "/issues/{issueId}/relations/{relationId}",
    operationId: "remove_issue_relation",
    summary: "Unlink two issues",
    description: "Removes a link between two issues.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ issueId, relationId: id }))
    .output(z.void()),
  getSubscription: operation({
    method: "GET",
    path: "/issues/{issueId}/subscription",
    operationId: "get_issue_subscription",
    summary: "Get an issue subscription",
    description:
      "Tells whether the user gets notified about an issue and who else does.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId }))
    .output(subscription),
  setSubscription: operation({
    method: "PUT",
    path: "/issues/{issueId}/subscription",
    operationId: "set_issue_subscription",
    summary: "Subscribe to an issue",
    description: "Turns notifications about an issue on or off for the user.",
    tag: TAG,
    area: AREA,
    synonyms: ["watch issue", "unsubscribe", "follow"],
  })
    .input(z.object({ issueId, subscribed: z.boolean() }))
    .output(subscription),
};
