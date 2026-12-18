import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";
import {
  gitAccountInputSchema,
  gitConnectionInputSchema,
  gitHubAppSetupInputSchema,
  gitRepositoryNameSchema,
  gitRepositorySettingsInputSchema,
  gitReviewSettingsInputSchema,
} from "../lib/cloud-git-contract";
import { gitStatusEvents } from "../lib/git-automation";
import { gitProviders } from "../lib/git-providers";
import { optionalFields, teamId } from "./shared";

const TAG = "Git";
const AREA = "git";
const browserOnly =
  "Git connections and accounts hold access tokens, so they change in the browser.";

const count = z.number().int();
const timestamp = z.iso.datetime({ offset: true });
export const gitProvider = z.enum(gitProviders);

const connectionId = cloudId.describe("Git connection ID.");
const repositoryId = cloudId.describe(
  "Repository ID. Find repositories with list_git_repositories.",
);
const providerParameter = gitProvider.describe("Git provider.");

const repository = z.object({
  id,
  provider: gitProvider,
  fullName: z.string(),
});

const connectedRepository = z.object({
  id,
  fullName: z.string(),
  private: z.boolean(),
  defaultBranch: z.string(),
  webhook: z.boolean(),
  syncedAt: timestamp.nullable(),
  teamId: id.nullable(),
  issueSync: z.boolean(),
});

const connection = z.object({
  id,
  provider: gitProvider,
  apiUrl: z.string(),
  account: z.string(),
  tokenPrefix: z.string(),
  automate: z.boolean(),
  codeAccess: z.boolean(),
  revision: count,
  enabledBy: z.string().nullable(),
  connectedAt: timestamp,
  syncedAt: timestamp.nullable(),
  lastDeliveryAt: timestamp.nullable(),
  lastError: z.string().nullable(),
  webhookUrl: z.string(),
  webhookSecret: z.string(),
  oauthClientId: z.string().nullable(),
  oauthCallbackUrl: z.string(),
  app: z.object({ slug: z.string(), configureUrl: z.string() }).nullable(),
  repositories: z.array(connectedRepository),
});

const statusRules = {
  draft: id.nullable(),
  open: id.nullable(),
  approved: id.nullable(),
  merged: id.nullable(),
} satisfies Record<(typeof gitStatusEvents)[number], z.ZodType>;

const teamStatusRules = z.object({
  team: z.object({ id, key: z.string(), name: z.string() }),
  statuses: z.array(z.object({ id, name: z.string(), category: z.string() })),
  rules: z.object(statusRules),
});

const reviewSettings = z.object({
  ...gitReviewSettingsInputSchema.shape,
  revision: count,
});

const account = z.object({
  provider: gitProvider,
  apiUrl: z.string(),
  login: z.string(),
  tokenPrefix: z.string(),
  revision: count,
  connectedAt: timestamp,
  lastUsedAt: timestamp.nullable(),
  lastError: z.string().nullable(),
});

const accountsByProvider = z.object({
  github: account.optional(),
  gitlab: account.optional(),
});

const providerConnection = z.object({ apiUrl: z.string(), oauth: z.boolean() });

const connectionFields = gitConnectionInputSchema.omit({
  connectionId: true,
  revision: true,
});

export const gitContract = {
  getSettings: operation({
    method: "GET",
    path: "/git-settings",
    operationId: "get_git_settings",
    summary: "Get the organization's Git setup",
    description:
      "Returns Git connections with their repositories and webhook secrets, status automation and code review settings.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "The response contains webhook secrets.",
    access: "session",
  })
    .input(z.object({}))
    .output(
      z.object({
        connections: z.array(connection),
        automations: z.array(teamStatusRules),
        settings: reviewSettings,
        credentialStorageAvailable: z.boolean(),
      }),
    ),
  getReviewSettings: operation({
    method: "GET",
    path: "/git-review-settings",
    operationId: "get_git_review_settings",
    summary: "Get code review settings",
    description:
      "Returns whether review walkthroughs, merge issues, commit links and back-link comments are used.",
    tag: TAG,
    area: AREA,
    mcp: "catalog",
  })
    .input(z.object({}))
    .output(reviewSettings),
  updateReviewSettings: operation({
    method: "PUT",
    path: "/git-review-settings",
    operationId: "update_git_review_settings",
    summary: "Change code review settings",
    description:
      "Replaces whether review walkthroughs, merge issues, commit links and back-link comments are used.",
    tag: TAG,
    area: AREA,
  })
    .input(reviewSettings.omit({ revision: true }))
    .output(reviewSettings),
  updateStatusRules: operation({
    method: "PATCH",
    path: "/teams/{teamId}/git-status-rules",
    operationId: "update_git_status_rules",
    summary: "Change which status pull requests move issues to",
    description:
      "Sets the workflow status a linked issue moves to when its pull request is drafted, opened, approved or merged. null leaves the issue unchanged.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        teamId,
        ...optionalFields(statusRules),
      }),
    )
    .output(teamStatusRules),
  listRepositories: operation({
    method: "GET",
    path: "/git-repositories",
    operationId: "list_git_repositories",
    summary: "List connected repositories",
    description: "Lists the repositories machdoch.cloud follows.",
    tag: TAG,
    area: AREA,
    synonyms: ["repos", "github", "gitlab"],
  })
    .input(z.object(cursorQuery))
    .output(page(repository)),
  setRepositorySettings: operation({
    method: "PUT",
    path: "/git-repositories/{repositoryId}/settings",
    operationId: "set_git_repository_settings",
    summary: "Choose a repository's team and issue sync",
    description:
      "Sets the team a repository belongs to and whether its provider issues sync into that team.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({ repositoryId, ...gitRepositorySettingsInputSchema.shape }),
    )
    .output(z.object(gitRepositorySettingsInputSchema.shape)),
  removeRepository: operation({
    method: "DELETE",
    path: "/git-repositories/{repositoryId}",
    operationId: "remove_git_repository",
    summary: "Stop following a repository",
    description:
      "Removes a repository. Its pull requests are unlinked from issues.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
  })
    .input(z.object({ repositoryId }))
    .output(z.void()),
  createConnection: operation({
    method: "POST",
    path: "/git-connections",
    operationId: "create_git_connection",
    summary: "Connect GitHub or GitLab with a token",
    description: "Connects a Git provider with an access token.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(connectionFields.extend({ provider: gitProvider }))
    .output(connection),
  updateConnection: operation({
    method: "PATCH",
    path: "/git-connections/{connectionId}",
    operationId: "update_git_connection",
    summary: "Change a Git connection",
    description:
      "Changes a connection's token, address, automation, code access or member sign-in.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(
      z.object({ connectionId, ...optionalFields(connectionFields.shape) }),
    )
    .output(connection),
  deleteConnection: operation({
    method: "DELETE",
    path: "/git-connections/{connectionId}",
    operationId: "delete_git_connection",
    summary: "Disconnect a Git provider",
    description:
      "Disconnects a connection, unlinks its pull requests from issues and removes the webhooks machdoch.cloud created.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(z.object({ connectionId }))
    .output(z.void()),
  syncConnection: operation({
    method: "POST",
    path: "/git-connections/{connectionId}/sync",
    operationId: "sync_git_connection",
    summary: "Sync a Git connection now",
    description:
      "Asks machdoch.cloud to read the connection's repositories and pull requests again.",
    tag: TAG,
    area: AREA,
    mcp: "catalog",
  })
    .input(z.object({ connectionId }))
    .output(z.object({})),
  listAvailableRepositories: operation({
    method: "GET",
    path: "/git-connections/{connectionId}/available-repositories",
    operationId: "list_available_git_repositories",
    summary: "List repositories a connection can add",
    description:
      "Lists the repositories the connection's token or app can reach.",
    tag: TAG,
    area: AREA,
    mcp: "catalog",
    openWorld: true,
  })
    .input(z.object({ connectionId, ...cursorQuery }))
    .output(page(z.object({ fullName: z.string(), private: z.boolean() }))),
  addRepository: operation({
    method: "POST",
    path: "/git-connections/{connectionId}/repositories",
    operationId: "add_git_repository",
    summary: "Follow a repository",
    description:
      "Adds a repository to a connection so its pull requests link to issues.",
    tag: TAG,
    area: AREA,
    mcp: "catalog",
    successStatus: 201,
    openWorld: true,
  })
    .input(z.object({ connectionId, fullName: gitRepositoryNameSchema }))
    .output(repository),
  startGitHubAppSetup: operation({
    method: "POST",
    path: "/github-app-setups",
    operationId: "start_github_app_setup",
    summary: "Start connecting a GitHub App",
    description:
      "Returns the GitHub address that creates and installs the app.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "The setup continues on GitHub in the browser.",
    access: "session",
  })
    .input(gitHubAppSetupInputSchema)
    .output(z.object({ url: z.string() })),
  getAccounts: operation({
    method: "GET",
    path: "/git-accounts",
    operationId: "get_git_accounts",
    summary: "Get your linked Git accounts",
    description:
      "Returns the GitHub and GitLab accounts you act as, and how each provider lets you sign in.",
    tag: TAG,
    area: AREA,
    mcp: "catalog",
  })
    .input(z.object({}))
    .output(
      z.object({
        accounts: accountsByProvider,
        connections: z.object({
          github: providerConnection.optional(),
          gitlab: providerConnection.optional(),
        }),
        credentialStorageAvailable: z.boolean(),
      }),
    ),
  connectAccount: operation({
    method: "POST",
    path: "/git-accounts",
    operationId: "connect_git_account",
    summary: "Link your Git account with a token",
    description:
      "Links your GitHub or GitLab account with a personal access token, replacing an earlier one.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(
      gitAccountInputSchema
        .omit({ revision: true })
        .extend({ provider: gitProvider }),
    )
    .output(account),
  disconnectAccount: operation({
    method: "DELETE",
    path: "/git-accounts/{provider}",
    operationId: "disconnect_git_account",
    summary: "Unlink your Git account",
    description:
      "Unlinks your account. Pull request actions, agent tasks and automations you own stop acting as you.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(z.object({ provider: providerParameter }))
    .output(z.void()),
  authorizeAccount: operation({
    method: "POST",
    path: "/git-accounts/{provider}/authorize",
    operationId: "authorize_git_account",
    summary: "Start signing in with GitHub or GitLab",
    description: "Returns the provider address where you approve the sign-in.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "The sign-in continues on the provider in the browser.",
    access: "session",
  })
    .input(z.object({ provider: providerParameter }))
    .output(z.object({ url: z.string() })),
};
