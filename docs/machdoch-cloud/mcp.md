# MCP

machdoch.cloud serves a remote MCP server at `https://<host>/mcp` through
`@pureportal/server`. Agents plan and track work (issues, comments, projects,
cycles, labels, initiatives) and start agent tasks with the same operations,
permissions and limits as the web app.

## Connecting

Use the full MCP URL when adding the connector:

```text
https://cloud.example.com/mcp
```

Settings → Account has four sections for agents:

- **Connect an agent** links and copies the setup for common clients, for
  example `claude mcp add --transport http machdoch-cloud https://cloud.example.com/mcp`.
- **Access tokens** creates a personal access token for clients without OAuth.
  The token is bound to the active organization and is shown once.
- **Connected apps** lists every OAuth client and access token with its
  organization, access, last use and recent tool calls, and revokes it.
- **Webhooks** sends events of the organization to an HTTPS URL, shows the
  signing secret once and lists recent deliveries with redelivery.

`/settings/connect-agent`, `/settings/access-tokens`,
`/settings/connected-apps` and `/settings/webhooks` lead to these sections.

## Authorization

`@pureportal/oauth` is the authorization server. Clients discover it through
`/.well-known/oauth-protected-resource/mcp` and
`/.well-known/oauth-authorization-server`, and register through Client ID
Metadata Documents or dynamic client registration at `/oauth/register`.
Authorization uses PKCE S256 and binds every token to the `/mcp` resource.

The consent page at `/oauth/consent` shows the client, how it was verified and
the requested access. A user in several organizations picks the organization
the connection works in. The grant is bound to that organization; membership
and role are checked again on every call.

| Scope         | Access                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mcp:read`    | Read issues, projects, cycles, teams, labels, tasks and pull requests                                                                            |
| `mcp:write`   | Create and change issues, comments, projects, cycles and labels                                                                                  |
| `mcp:execute` | Start agent tasks, chats, automations and pull request fixes, post releases and pull request comments, and send events to an outside webhook URL |

`mcp:execute` is never requested up front; a client gets it through a step-up
consent on first use. Clients with only `mcp:read` see only read tools.

## Tools

The server lists the task tools in [mcp-tools.md](mcp-tools.md) plus the four
catalog tools `search_operations`, `run_read_operation`, `run_write_operation`
and `run_script`, which reach every other operation in the API.
`pnpm --filter @machdoch/cloud docs:mcp` regenerates the list from
`openapi/machdoch-cloud.tools.json`.

Sign-in, account security, organization administration, Git and runner setup,
connected apps and access tokens stay in the web app;
[agent-parity.md](agent-parity.md) lists every excluded operation.

Issue descriptions, comments and other text written by people or connected
systems are returned as untrusted content.

## Prompts

- `start_issue` starts an agent task on an issue once you confirm the
  execution profile.
- `triage_inbox` sorts your unread notifications and suggests what to do
  first.
- `review_cycle` reports a team's cycle progress and the issues at risk.

## Views

Clients with MCP Apps show these tools as views. Other clients get the same
data as `structuredContent` and a text summary.

| Tool         | View                               | Shows                                                                              |
| ------------ | ---------------------------------- | ---------------------------------------------------------------------------------- |
| `show_issue` | `ui://machdoch-cloud/issue-card`   | Status, priority, due date and latest agent task; marks the issue done             |
| `show_run`   | `ui://machdoch-cloud/run-progress` | Stage, latest activity and pull request, refreshed until the task ends; cancels it |
| `show_board` | `ui://machdoch-cloud/board`        | Issue counts inline; columns in fullscreen, where issues move between statuses     |

Views load nothing from the network and act only through the tools of the
signed-in client, so every action keeps its scopes and permissions.
`pnpm build:mcp-views` bundles `src/mcp-views` into `dist/mcp-views`;
`pnpm build`, `pnpm test` and `pnpm tools:snapshot` run it, and the Docker image
copies the files.

## Events

machdoch.cloud sends these events to webhook subscriptions of the
organization, signed with Standard Webhooks. Issue and task events reach only
subscriptions whose owner can see the team.

| Event                                | Sent when                                          | Data                                                    |
| ------------------------------------ | -------------------------------------------------- | ------------------------------------------------------- |
| `machdoch-cloud.issue.created`       | An issue is created                                | `issueId`, `identifier`, `teamId`, `projectId`, `state` |
| `machdoch-cloud.issue.closed`        | An issue is completed or canceled                  | `issueId`, `identifier`, `teamId`, `projectId`, `state` |
| `machdoch-cloud.task.completed`      | An agent task succeeds                             | `taskId`, `issueId`, `profileId`                        |
| `machdoch-cloud.task.failed`         | An agent task fails or runs out of time            | `taskId`, `issueId`, `profileId`, `state`               |
| `machdoch-cloud.pull_request.opened` | A pull request is opened in a connected repository | `pullRequestId`, `repository`, `number`, `url`          |

Every event names its subject with `uri` (`machdoch-cloud://<type>/<id>`),
`webUrl` (`/open/<type>/<id>`) and title.

## Deployment

1. Set `MACHDOCH_CLOUD_ORIGIN` to the public HTTPS origin. It is the OAuth
   issuer and the MCP resource origin.
2. Route `/mcp`, `/oauth/*` and `/.well-known/oauth-*` to the application
   without rewriting the public host; other hosts get `421`.
3. Turn off response buffering for `/mcp`; clients keep event streams open on
   it.
4. Do not put the MCP endpoint behind an authentication layer that replaces its
   OAuth challenges.

## Checks

| Command               | Checks                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `pnpm conformance`    | The kit conformance suite against the built server at `MACHDOCH_CLOUD_CONFORMANCE_PAGES`                     |
| `pnpm test:parity`    | Every API call the signed-in UI makes is reachable by agents; writes `parity-results`                        |
| `pnpm parity:report`  | Rewrites [agent-parity.md](agent-parity.md)                                                                  |
| `pnpm evals`          | Agent tasks on Claude Code, Codex and Copilot CLI against an in-memory server; `pnpm evals:gate` scores them |
| `pnpm test:mcp-views` | Renders each view from fixture results in Chromium after `pnpm build:mcp-views`                              |
| `pnpm tools:snapshot` | Rewrites `openapi/machdoch-cloud.tools.json` after tool changes                                              |

Run them in `apps/cloud`. Conformance and parity need `pnpm build` and a
PostgreSQL database in `MACHDOCH_CLOUD_DATABASE_URL`. CI runs both on every
change; evals need signed-in agent CLIs and run locally.
