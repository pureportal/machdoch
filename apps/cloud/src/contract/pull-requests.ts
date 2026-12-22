import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId, issueStates } from "../lib/cloud-contract";
import {
  gitAutoMergeInputSchema,
  gitCommentInputSchema,
  gitMergeInputSchema,
  gitMergeMethods,
  gitRetargetInputSchema,
  gitReviewGuideInputSchema,
  gitReviewInputSchema,
  gitUpdateBranchInputSchema,
} from "../lib/cloud-git-contract";
import {
  gitChecksStates,
  gitReviewDecisions,
  pullRequestStages,
} from "../lib/git-automation";
import { pullRequestFixInputSchema } from "../lib/pull-request-fixes";
import { gitProvider } from "./git";
import { issueId, UNTRUSTED } from "./shared";

const TAG = "Pull requests";
const AREA = "git";

const count = z.number().int();
const timestamp = z.iso.datetime({ offset: true });
const untrusted = z.string().describe(UNTRUSTED);
const state = z.enum(["open", "closed", "merged"]);
const stage = z.enum(pullRequestStages);

const pullRequestId = cloudId.describe(
  "Pull request ID. Find pull requests with list_pull_requests.",
);

const stackLink = z.object({
  id,
  number: count,
  title: untrusted,
  headRef: z.string(),
  baseRef: z.string(),
  state,
});

const pullRequest = z.object({
  id,
  provider: gitProvider,
  repositoryId: id,
  repository: z.string(),
  number: count,
  title: untrusted,
  url: z.string(),
  state,
  draft: z.boolean(),
  author: z.string().nullable(),
  headRef: z.string(),
  headSha: z.string(),
  baseRef: z.string(),
  defaultBranch: z.string(),
  mergeableState: z.string().nullable(),
  additions: count,
  deletions: count,
  changedFiles: count,
  checks: z.enum(gitChecksStates).nullable(),
  review: z.enum(gitReviewDecisions).nullable(),
  stage,
  closes: z.boolean(),
  mergedAt: timestamp.nullable(),
  updatedAt: timestamp,
  requestedReviewers: z.array(z.string()),
  stack: z
    .object({
      parent: stackLink.nullable(),
      children: z.array(stackLink),
      depth: count,
      size: count,
      retargetTo: z.string().nullable(),
    })
    .nullable(),
});

const linkedIssue = z.object({
  id,
  identifier: z.string(),
  title: untrusted,
  statusName: z.string(),
  state: z.enum(issueStates),
  closes: z.boolean(),
});

const listing = z.object({ pullRequest, issues: z.array(linkedIssue) });

const details = z.object({
  pullRequest,
  body: untrusted,
  mergeable: z.boolean().nullable(),
  checks: z.object({
    conclusion: z.enum(gitChecksStates),
    runs: z.array(
      z.object({
        name: z.string(),
        state: z.enum(["success", "failure", "pending", "skipped"]),
        url: z.string().nullable(),
      }),
    ),
  }),
  reviews: z.array(
    z.object({
      author: z.string(),
      state: z.string(),
      submittedAt: timestamp.nullable(),
    }),
  ),
  comments: z.array(
    z.object({
      id: count,
      author: z.string(),
      body: untrusted,
      path: z.string(),
      line: count.nullable(),
      diffHunk: z.string(),
      url: z.string(),
      createdAt: timestamp,
    }),
  ),
  conversation: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["comment", "review"]),
      author: z.string(),
      body: untrusted,
      state: z.string().nullable(),
      url: z.string().nullable(),
      createdAt: timestamp,
    }),
  ),
  commits: z.array(
    z.object({
      sha: z.string(),
      message: untrusted,
      author: z.string(),
      url: z.string().nullable(),
      committedAt: timestamp.nullable(),
    }),
  ),
  issues: z.array(linkedIssue),
  issueSuggestion: z.boolean(),
  canMerge: z.boolean(),
  fixable: z.boolean(),
  autoMerge: z.boolean(),
  actingAs: z.string().nullable(),
  agentLogin: z.string(),
  mergeMethods: z.array(z.enum(gitMergeMethods)),
});

const file = z.object({
  filename: z.string(),
  previousFilename: z.string().nullable(),
  status: z.string(),
  additions: count,
  deletions: count,
  patch: untrusted.nullable(),
});

const reviewGuide = z.object({
  id,
  headSha: z.string(),
  state: z.enum(["waiting", "ready", "failed"]),
  error: z.string().nullable(),
  sections: z.array(
    z.object({
      title: z.string(),
      purpose: z.string(),
      impact: z.string(),
      files: z.array(z.string()),
    }),
  ),
  createdAt: timestamp,
});

const deliveryBase = {
  id: z.string(),
  at: timestamp,
  pullRequestId: id.nullable(),
};

const deliveryEntry = z.discriminatedUnion("kind", [
  z.object({
    ...deliveryBase,
    kind: z.literal("task"),
    runId: id,
    title: z.string(),
    purpose: z.enum(["implement", "check", "fix", "resolve"]),
    state: z.string(),
  }),
  z.object({
    ...deliveryBase,
    kind: z.enum(["opened", "merged", "closed"]),
  }),
  z.object({
    ...deliveryBase,
    kind: z.literal("review"),
    author: z.string(),
    decision: z.enum(["approved", "changes_requested", "commented"]),
    body: untrusted,
    url: z.string().nullable(),
    automated: z.boolean(),
  }),
  z.object({
    ...deliveryBase,
    kind: z.literal("comment"),
    author: z.string(),
    body: untrusted,
    url: z.string().nullable(),
    automated: z.boolean(),
  }),
  z.object({
    ...deliveryBase,
    kind: z.literal("automation"),
    automationId: id,
    name: z.string(),
    state: z.enum([
      "queued",
      "running",
      "waiting",
      "succeeded",
      "failed",
      "skipped",
    ]),
    detail: z.string(),
    link: z.string().nullable(),
  }),
]);

const pullRequestAction = (
  method: "POST" | "PUT",
  path: string,
  operationId: string,
  summary: string,
  description: string,
  extra: {
    confirm?: boolean;
    destructive?: boolean;
    scope?: "mcp:execute";
  } = {},
) =>
  operation({
    method,
    path: `/pull-requests/{pullRequestId}/${path}`,
    operationId,
    summary,
    description,
    tag: TAG,
    area: AREA,
    openWorld: true,
    ...extra,
  });

export const pullRequestsContract = {
  list: operation({
    method: "GET",
    path: "/pull-requests",
    operationId: "list_pull_requests",
    summary: "List pull requests and their issues",
    description:
      "Lists open pull requests and those closed in the last weeks with their linked issues. stage narrows the list.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["PRs", "merge requests"],
  })
    .input(z.object({ stage: stage.optional(), ...cursorQuery }))
    .output(page(listing)),
  reviewInbox: operation({
    method: "GET",
    path: "/pull-request-reviews",
    operationId: "get_review_inbox",
    summary: "Get the pull requests you author or review",
    description:
      "Returns your linked Git accounts and the pull requests you opened or are asked to review.",
    tag: TAG,
    area: AREA,
    synonyms: ["my reviews", "review requests"],
  })
    .input(z.object({}))
    .output(
      z.object({
        accounts: z.array(
          z.object({ provider: gitProvider, login: z.string() }),
        ),
        pullRequests: z.array(listing),
      }),
    ),
  get: operation({
    method: "GET",
    path: "/pull-requests/{pullRequestId}",
    operationId: "get_pull_request",
    summary: "Get a pull request",
    description:
      "Returns a pull request with its description, checks, reviews, comments, commits, linked issues and what you can do with it.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    openWorld: true,
  })
    .input(z.object({ pullRequestId }))
    .output(details),
  files: operation({
    method: "GET",
    path: "/pull-requests/{pullRequestId}/files",
    operationId: "list_pull_request_files",
    summary: "List a pull request's changed files",
    description: "Lists changed files with their patches.",
    tag: TAG,
    area: AREA,
    openWorld: true,
  })
    .input(z.object({ pullRequestId, ...cursorQuery }))
    .output(page(file)),
  getReviewGuide: operation({
    method: "GET",
    path: "/pull-requests/{pullRequestId}/review-guide",
    operationId: "get_review_guide",
    summary: "Get a pull request's review walkthrough",
    description:
      "Returns the walkthrough an agent wrote for the pull request's latest commit, and whether walkthroughs are on.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ pullRequestId }))
    .output(z.object({ enabled: z.boolean(), guide: reviewGuide.nullable() })),
  startReviewGuide: operation({
    method: "POST",
    path: "/pull-requests/{pullRequestId}/review-guide",
    operationId: "start_review_guide",
    summary: "Write a review walkthrough",
    description:
      "Has an agent write a walkthrough of the pull request's changes. Choose providerId and model with list_ai_models.",
    tag: TAG,
    area: AREA,
    scope: "mcp:execute",
  })
    .input(z.object({ pullRequestId, ...gitReviewGuideInputSchema.shape }))
    .output(reviewGuide),
  fix: operation({
    method: "POST",
    path: "/pull-requests/{pullRequestId}/fix",
    operationId: "fix_pull_request",
    summary: "Have an agent fix checks or review comments",
    description:
      "Starts an agent task that fixes the failing checks or addresses the review comments on the pull request branch.",
    tag: TAG,
    area: AREA,
    scope: "mcp:execute",
  })
    .input(z.object({ pullRequestId, ...pullRequestFixInputSchema.shape }))
    .output(z.object({ id: id.describe("Agent task ID.") })),
  merge: pullRequestAction(
    "POST",
    "merge",
    "merge_pull_request",
    "Merge a pull request",
    "Merges the pull request on the provider as you. headSha must be the commit you checked.",
    { destructive: true },
  )
    .input(z.object({ pullRequestId, ...gitMergeInputSchema.shape }))
    .output(pullRequest),
  close: pullRequestAction(
    "POST",
    "close",
    "close_pull_request",
    "Close a pull request",
    "Closes the pull request on the provider without merging.",
    { destructive: true },
  )
    .input(z.object({ pullRequestId }))
    .output(pullRequest),
  setAutoMerge: pullRequestAction(
    "PUT",
    "auto-merge",
    "set_pull_request_auto_merge",
    "Turn auto-merge on or off",
    "Has the provider merge the pull request once its checks and reviews pass.",
  )
    .input(z.object({ pullRequestId, ...gitAutoMergeInputSchema.shape }))
    .output(pullRequest),
  updateBranch: pullRequestAction(
    "POST",
    "update-branch",
    "update_pull_request_branch",
    "Update a pull request with its base branch",
    "Merges the base branch into the pull request branch. headSha must be the commit you checked.",
  )
    .input(z.object({ pullRequestId, ...gitUpdateBranchInputSchema.shape }))
    .output(pullRequest),
  retarget: pullRequestAction(
    "POST",
    "retarget",
    "retarget_pull_request",
    "Change a pull request's base branch",
    "Points the pull request at another base branch.",
  )
    .input(z.object({ pullRequestId, ...gitRetargetInputSchema.shape }))
    .output(pullRequest),
  createIssue: operation({
    method: "POST",
    path: "/pull-requests/{pullRequestId}/issues",
    operationId: "create_issue_from_pull_request",
    summary: "Create an issue for a pull request",
    description: "Creates an issue from the pull request and links them.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(z.object({ pullRequestId }))
    .output(z.object({ issueId: id })),
  comment: pullRequestAction(
    "POST",
    "comments",
    "comment_on_pull_request",
    "Comment on a pull request",
    "Posts a comment on the provider as you.",
    { scope: "mcp:execute", confirm: true },
  )
    .input(z.object({ pullRequestId, ...gitCommentInputSchema.shape }))
    .output(z.object({ url: z.string(), actingAs: z.string() })),
  review: pullRequestAction(
    "POST",
    "reviews",
    "review_pull_request",
    "Review a pull request",
    "Approves, requests changes or comments as a review on the provider as you.",
    { scope: "mcp:execute", confirm: true },
  )
    .input(z.object({ pullRequestId, ...gitReviewInputSchema.shape }))
    .output(z.object({ actingAs: z.string() })),
  issueActivity: operation({
    method: "GET",
    path: "/issues/{issueId}/git-activity",
    operationId: "get_issue_git_activity",
    summary: "Get an issue's pull requests and commits",
    description: "Returns the pull requests and commits linked to an issue.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId }))
    .output(
      z.object({
        pullRequests: z.array(pullRequest),
        commits: z.array(
          z.object({
            sha: z.string(),
            repository: z.string(),
            message: untrusted,
            author: z.string(),
            url: z.string().nullable(),
            closes: z.boolean(),
            linkedAt: timestamp,
          }),
        ),
      }),
    ),
  issueDelivery: operation({
    method: "GET",
    path: "/issues/{issueId}/delivery",
    operationId: "get_issue_delivery",
    summary: "Get how an issue is being delivered",
    description:
      "Returns the agent tasks, automations, pull request events, reviews and comments that deliver an issue, oldest first.",
    tag: TAG,
    area: AREA,
    openWorld: true,
  })
    .input(z.object({ issueId }))
    .output(
      z.object({
        pullRequests: z.array(
          z.object({
            id,
            repository: z.string(),
            number: count,
            title: untrusted,
            stage,
            url: z.string(),
          }),
        ),
        entries: z.array(deliveryEntry),
        unavailable: z.array(z.string()),
      }),
    ),
};
