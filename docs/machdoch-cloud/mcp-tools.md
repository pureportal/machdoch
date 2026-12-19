# machdoch.cloud MCP tools

Generated from `openapi/machdoch-cloud.tools.json` by `pnpm --filter @machdoch/cloud docs:mcp`. The list shows what a client with `mcp:read` and `mcp:write` sees.

## Tools

| Tool                          | Title                               | Access             | Description                                                                                                                                               |
| ----------------------------- | ----------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_comment`              | Comment on an issue                 | Write              | Adds a comment to an issue and notifies its subscribers.                                                                                                  |
| `create_issue`                | Create an issue                     | Write              | Creates an issue in a team.                                                                                                                               |
| `delete_webhook_subscription` | Delete a webhook subscription       | Write, destructive | Stops sending events to the subscription's URL and deletes it.                                                                                            |
| `get_cycle`                   | Get a cycle                         | Read               | Returns a cycle with its issues and totals.                                                                                                               |
| `get_issue`                   | Get an issue                        | Read               | Reads one issue with its description and acceptance criteria.                                                                                             |
| `get_project`                 | Get a project                       | Read               | Returns one project with its status, lead and dates.                                                                                                      |
| `get_pull_request`            | Get a pull request                  | Read               | Returns a pull request with its description, checks, reviews, comments, commits, linked issues and what you can do with it.                               |
| `get_run`                     | Get a task                          | Read               | Returns a task with its timeline, attempts, review, delivery, changed files and files it produced.                                                        |
| `get_team_workflow`           | Get a team's workflow               | Read               | Lists a team's issue statuses in order, each with its category, and the status new issues start in.                                                       |
| `list_comments`               | List an issue's comments            | Read               | Lists the comments on an issue, newest first.                                                                                                             |
| `list_cycles`                 | List cycles                         | Read               | Lists the cycles (sprints) in teams you can see, newest first.                                                                                            |
| `list_event_types`            | List event types                    | Read               | Lists the events this app can send to a webhook subscription, with what each one means.                                                                   |
| `list_execution_profiles`     | List execution profiles             | Read               | Lists where tasks run for each project: repository, executor, model and limits.                                                                           |
| `list_labels`                 | List labels                         | Read               | Lists a team's labels, archived ones included, ordered by name.                                                                                           |
| `list_members`                | List members                        | Read               | Lists everyone in the organization with their role, teams and whether their access is active.                                                             |
| `list_notifications`          | List your notifications             | Read               | Lists your inbox, newest first: assignments, comments, mentions, finished tasks, pull requests, loop requests, SLA breaches and project update reminders. |
| `list_projects`               | List projects                       | Read               | Lists the projects in teams you can see, ordered by name.                                                                                                 |
| `list_pull_requests`          | List pull requests and their issues | Read               | Lists open pull requests and those closed in the last weeks with their linked issues.                                                                     |
| `list_runs`                   | List tasks                          | Read               | Lists agent tasks, newest first.                                                                                                                          |
| `list_teams`                  | List teams                          | Read               | Lists the teams the user can see, ordered by name.                                                                                                        |
| `list_webhook_subscriptions`  | List webhook subscriptions          | Read               | Lists the webhook subscriptions of the signed-in user with their URL, event types and whether delivery is disabled.                                       |
| `search_issues`               | Search issues                       | Read               | Finds issues by text, team, scope and filters, newest activity first unless sort says otherwise.                                                          |
| `set_issue_labels`            | Set an issue's labels               | Write              | Replaces the labels on an issue with the given list.                                                                                                      |
| `update_issue`                | Update an issue                     | Write              | Changes the given fields of an issue.                                                                                                                     |
| `search_operations`           | Search operations                   | Read               | Finds operations by what you want to do, in the user's words.                                                                                             |
| `run_read_operation`          | Run a read operation                | Read               | Runs one read operation found with search_operations, with its input object.                                                                              |
| `run_write_operation`         | Run a write operation               | Write, destructive | Runs one write operation found with search_operations, with its input object.                                                                             |
| `run_script`                  | Run a read-only script              | Read               | Runs JavaScript to join, filter or aggregate many reads in one call.                                                                                      |

## Events

| Event                                | Description                                          |
| ------------------------------------ | ---------------------------------------------------- |
| `machdoch-cloud.issue.closed`        | An issue was completed or canceled.                  |
| `machdoch-cloud.issue.created`       | An issue was created.                                |
| `machdoch-cloud.pull_request.opened` | A pull request was opened in a connected repository. |
| `machdoch-cloud.task.completed`      | An agent task succeeded.                             |
| `machdoch-cloud.task.failed`         | An agent task failed or ran out of time.             |
