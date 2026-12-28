# machdoch.cloud

Self-hosted planning, AI tasks and chat, team administration, and remote access to Machdoch clients. Accounts, linked devices, settings and credentials are stored in PostgreSQL.

## Install

The Linux image is `ghcr.io/pureportal/machdoch-cloud:latest`. It requires PostgreSQL 18 and these environment variables:

```text
MACHDOCH_CLOUD_DATABASE_URL=postgresql://user:password@postgres:5432/machdoch
MACHDOCH_CLOUD_ORIGIN=https://cloud.example.com
AUTH_SECRET=<at least 32 random bytes>
```

Start the container behind an HTTPS reverse proxy and expose port 43188. On first start, Cloud prints a one-time setup link; open it to create the owner account. Cloud generates its credential encryption key in PostgreSQL. When rotating `AUTH_SECRET`, keep the old value in `AUTH_SECRET_PREVIOUS` until existing sessions expire.

Owners can turn on sign-in with PurePortal ID in the sign-in settings. `PUREPORTAL_ACCOUNT_URL` overrides the account server. `PUREPORTAL_ID_CLIENT_ID`, `PUREPORTAL_ACCOUNT_CLIENT_KEY` (PEM private key) and `PUREPORTAL_ACCOUNT_CLIENT_KEY_ID` are only for the hosted machdoch.cloud and are set together. `PASSWORD_BREACH_CHECK=off` disables the breached-password lookup for installations without internet access. `MACHDOCH_CLOUD_INTEGRATIONS_PRIVATE_NETWORK=enabled` lets integrations connect to servers on private networks.

To see how your team uses Cloud, set `ANALYTICS_PROVIDER` to `mimorii` or `swetrix`, `ANALYTICS_URL` to that server and `ANALYTICS_SITE` to the site key (Mimorii) or project ID (Swetrix). People are asked first, and the notice links your privacy policy. Without these variables nothing is measured.

```bash
docker run --detach --name machdoch-cloud --restart unless-stopped \
  --publish 127.0.0.1:43188:43188 \
  --env MACHDOCH_CLOUD_DATABASE_URL --env MACHDOCH_CLOUD_ORIGIN --env AUTH_SECRET \
  --volume machdoch-cloud-home:/home/node/.machdoch-cloud \
  --device /dev/kvm --group-add "$(getent group kvm | cut -d: -f3)" \
  --security-opt writable-cgroups=true \
  ghcr.io/pureportal/machdoch-cloud:latest
```

The proxy must preserve `Host`, `Origin`, `Authorization`, cookies, and WebSocket upgrades under `/api/gateway/connect/`. Configure HTTPS at the proxy. `PORT` and `MACHDOCH_CLOUD_LISTEN_ADDRESS` optionally change the listener. The default listener is `0.0.0.0:43188`.

Back up PostgreSQL, including the installation key. Optional AI execution workers, repository access, email delivery, private preview domains and artifact storage retain their own configuration requirements; configure the integrations that you use.

## Upgrade an existing installation

1. Stop the old application and take a verified backup of its database, configuration and settings key.
2. Provision PostgreSQL and set `MACHDOCH_CLOUD_DATABASE_URL` on the new image.
3. For the first start, retain the existing `/config` mounts and the settings encryption key source. The importer discovers `/config/fleet-manager.json`; a source installation elsewhere can use `serve --import-config /absolute/path/to/config.json`.
4. Start the new image on the same public address. Startup imports the organization, device credentials and revocations, enrollment grants, audit history, profile revisions, assignments, captured device settings and session routes in one PostgreSQL transaction. Secrets are decrypted with the source key and encrypted with the installation key. Existing Cloud data is never overwritten.
5. The importer compares the imported rows, verifies the committed organization, and then deletes the SQLite database and its journal files. It also removes unchanged, writable configuration and key files within the source configuration directory. Read-only mounts, symlinks, external key files and files changed during import are retained. Failed imports retain the source. A committed import whose cleanup was interrupted resumes without duplicating data, including after SQLite was deleted. Check the startup migration result before removing the old mounts and any explicit migration argument or environment variable.

The imported organization keeps its data; the owner account is created again from the setup link printed on first start. Device credentials and installation identity are retained, so linked clients reconnect without reenrollment. Remote controls are available to the installation organization's owners and administrators. Other organization roles cannot control its clients.

Unsupported source tables, unavailable encryption keys or a populated remote-device destination stop migration without removing source data. Stop all old application processes before upgrading. Do not run the old and new applications against the same installation concurrently.

When upgrading an installation that already used Cloud credentials, supply its existing `MACHDOCH_CLOUD_ENCRYPTION_KEY` for the first start. It is verified and persisted; it is no longer required on subsequent starts.

## Accounts and sign-in

People sign in with a password, a passkey, an email link once email delivery is configured, their organization's SSO, or PurePortal ID. Owners and administrators must use two-step verification; Account → Security sets up an authenticator app or passkey and manages sessions. Changing members, roles, organization details or email delivery asks you to verify again when you last signed in more than 10 minutes ago. Settings → Access invites people and configures SSO and the organization's sign-in policy. If someone loses every sign-in method, `pnpm --filter @machdoch/cloud cloud:recover-account <email>` with `MACHDOCH_CLOUD_DATABASE_URL` and `AUTH_SECRET` prints a one-time recovery link valid for 24 hours. The Machdoch desktop app signs in through the system browser and keeps its credential in the operating system's credential store.

**Roles** decide what each person can do. Settings → Roles lists the built-in Owner, Administrator, Member, Viewer and Guest roles and lets you create your own from individual permissions, such as editing issues, commenting, starting AI tasks, merging pull requests or managing Git connections. A role reaches either all teams or only the teams a person is assigned to; Guest and other assigned-team roles suit external collaborators, who see only those teams and the people in them. Settings → Access invites people with a role; Settings → Members sets a person's role and teams. Nobody can grant a permission they lack, and only owners grant roles that manage people or roles. Connected apps and MCP clients need the **Connect apps and MCP clients** permission; they never receive administration permissions, list only the tools the role allows, and the MCP tool `get_my_access` returns the current role, permissions and teams. The API exposes `GET /api/v1/me/access` and `GET`, `POST`, `PATCH` and `DELETE /api/v1/roles`.

## Plans

A plan belongs to the server and covers everyone in its organization.

|               | Free | Plus | Pro       |
| ------------- | ---- | ---- | --------- |
| Open projects | 3    | 20   | Unlimited |
| Automations   |      | ✓    | ✓         |
| Releases      |      |      | ✓         |
| Branding      |      |      | ✓         |

Owners and administrators upgrade, cancel and restore a purchase under **Settings → Plan**. Without a paid plan, existing projects, automations, releases and branding stay readable and editable; automations stop running. The server checks its plan with the account server once a day.

## Clients

Open **Clients** to inspect devices, enroll or revoke them, open remote workspaces, and manage profiles. The remote workspace retains chat, tasks, scheduler, RALPH, files, Git, terminal, services, previews, speech and media controls. Device-backed features still depend on the connected client's capabilities.

The [Android controller](../fleet-android/README.md) uses the same Cloud sign-in and remote views. Updated desktop and CLI clients use the Cloud name while retaining their enrolled device identity.

## Linked client agents

Create an execution profile with the **Linked client** target and choose Codex CLI, Claude Code or the client's configured Machdoch agent. Enroll a runner for the profile and link the matching local checkout with `machdoch cloud connect`. Start the runner from the desktop workspace connection (**Run tasks**) or with `machdoch cloud run <connection id>`.

Delegated issues run in a separate checkout of the profile's base commit. Required checks run in another checkout built from the uploaded candidate. A verified result is added to the local repository as a `machdoch/…` branch; the working tree, uncommitted files and existing branches are not changed.

## Cloud sandbox

**Cloud sandbox** profiles of the organization that runs the server run on the server itself, without enrolling a runner: Cloud finds the supervisor, QEMU, kernel, initramfs and disk image in `~/.machdoch-cloud/sandbox` (QEMU also in its default install location) and starts a **This server** runner for every enabled profile. On Linux it moves its own processes into a child cgroup and gives the sandbox a sibling, so run it with cgroup delegation, such as `Delegate=yes` in a systemd unit. **AI setup** names anything that is missing. Pause a profile to stop its server runner; **Add runner** enrolls other machines.

The server image contains the whole sandbox. Its container needs the host's KVM device, the host `kvm` group (its numeric ID from `getent group kvm`) and a writable cgroup, which Docker delegates to the container user. Keep `/home/node/.machdoch-cloud` on a volume: it holds CLI sign-ins and runner state. With Docker Compose:

```yaml
services:
  cloud:
    image: ghcr.io/pureportal/machdoch-cloud:latest
    devices:
      - /dev/kvm
    group_add:
      - "108"
    security_opt:
      - writable-cgroups=true
    volumes:
      - cloud-home:/home/node/.machdoch-cloud

volumes:
  cloud-home:
```

## Agent

**Agent** answers questions about issues, projects, initiatives, cycles and teams using a configured AI provider. It looks up workspace data the user can access with read-only tools, including full comment threads, and asks a clarifying question when a request is ambiguous. It drafts new issues, issue changes (including description, estimate and labels), bulk changes across issues, archiving and restoring, issue links, comments, project status updates and triage decisions as proposals that change nothing until the user confirms them. Confirmed proposals run as the user, so they fail when the user's role or team access no longer allows the change. Issue identifiers such as `PLAT-12` in Agent answers, comments and descriptions link to the issue, and `/cloud/issues/PLAT-12` opens it. Open it from the sidebar, as a panel on any page with ⌘J (the current issue, project, cycle or team is added to its context), or as a full page. On an issue, the **Agent** menu runs common requests in one click, such as summarizing, writing acceptance criteria, breaking it into sub-issues or drafting a plan. No sandbox is started.

Attach, paste or drop images and files (up to six per message, 50 MB each) in the Agent composer. Agent sees attached images (PNG, JPEG, WebP and GIF up to 5 MB) through API providers and the Claude and Codex CLIs, and reads text, Markdown, CSV and JSON documents. It opens issue attachments with `view_attachment`, shows images in place in its answers, and can attach conversation files to new or changed issues and comments; on confirmation they are copied to the issue. Issues have an **Attachments** section, and images pasted or dropped into descriptions, acceptance criteria and comments are uploaded and shown in place. Attachments follow the access of their issue; conversation files are visible only to their owner.

Owners and administrators can let Agent hand work to a connected client: it lists online clients with `list_clients` and proposes a session with `propose_client_session`, optionally in goal mode for long-running changes. Confirming starts the session on the client. When the session belongs to an issue, the client receives a 24-hour upload link (`POST /api/v1/attachment-uploads/<token>?name=<file name>`) so the images, videos and documents it produces appear on the issue. **Resolve conflicts**, **Fix checks** and **Address comments** on pull requests start the client session right away; **Open in client** can start it, with or without goal mode.

The server image includes the Claude, Codex and Copilot CLIs for AI providers. Add a CLI provider under **AI providers** and choose **Sign in**: Cloud runs the CLI's own login on the host and shows its sign-in page and code (for Claude, paste the code shown after signing in). Each CLI provider keeps its sign-in in its own directory under `MACHDOCH_CLOUD_CLI_HOME` (default `~/.machdoch-cloud/cli`); keep it on a volume. CLI providers never receive API keys. `PUREPORTAL_AI_CLAUDE_PATH`, `PUREPORTAL_AI_CODEX_PATH` and `PUREPORTAL_AI_COPILOT_PATH` override the executables; `PUREPORTAL_AI_CLI=disabled` turns CLI providers off. Sandbox tasks use the same providers: their model requests run on the cloud server, so a signed-in CLI provider also powers **Cloud sandbox** and **Client sandbox** profiles.

## Automations

**Automations** run actions when something happens in a team: an issue is created, its status, priority or assignee changes, a label or comment is added, a linked pull request changes stage, a repository event arrives (see below), a release is created, a schedule is due (optionally for each matching issue), a webhook is called, or someone runs it manually from an issue (**Automate**). Conditions use the issue filters. Actions set status or priority, assign, add or remove labels, comment, create (sub-)issues, ask Agent, start an AI task, prepare a release, let Agent write channel posts for a release or, for owners and administrators, send an HTTPS webhook or start a session on a connected client, optionally in goal mode. Writing posts can wait until enough issues or estimate points shipped since the channel's last post; smaller releases add up and the post covers them all. Text supports variables such as `{{issue.identifier}}`, `{{comment.body}}`, `{{payload.title}}` and `{{agent.answer}}`. Start from a template, such as answering `@agent` in comments, Agent triage, breaking issues into sub-issues, weekly project updates, a LinkedIn post once enough has shipped, implementing labeled issues on a client in goal mode or closing stale backlog issues. Agent can also list, explain, create and change automations from a conversation; each one is a proposal the user confirms and runs with their permissions.

## GitHub and GitLab

Owners and administrators connect GitHub under **Settings → Git** with **Sign in with GitHub**: Cloud runs the GitHub CLI's device sign-in on the host (the server image includes it) and shows the code to enter on GitHub, then opens the repository picker. GitLab, GitHub Enterprise and self-managed GitLab connect with an access token (**Use a token** for GitHub). With an HTTPS public address, Cloud registers webhooks itself; otherwise the settings show the webhook address and secret to add by hand. Pull requests and merge requests from all connected repositories appear under **Pull requests**; they link to issues by branch name, title or closing words, and linked issues move through the team's status rules. A merge completes an issue only when it lands on the repository's default branch. Pull requests based on another pull request's branch are shown as a stack; once the base is merged, **Retarget** moves them onto its target.

Every member can connect an own GitHub or GitLab account under **Account → Git accounts** with **Sign in with GitHub** (the same device sign-in), a personal access token or, when an administrator added an OAuth app to the connection (**Member sign-in**, using the callback URL shown there), with the provider's own sign-in page. Expiring sign-ins, such as GitLab's, are refreshed automatically. Merges, comments, reviews and retargets a member starts then act as that account; without one they use the organization connection. Repository events from a connected account's login count as that member's actions.

The **Repository event** trigger reacts to pushes, created branches and tags, deleted branches, opened, updated, ready, draft, merged, closed and reopened pull requests, approvals, requested changes, review comments, withdrawn approvals, comments, passing or failing checks and merged stack bases. It filters by repository, target branch, source branch, user and text. Branch patterns use `*`, `**`, `!` to exclude and `$default` for the default branch, so `!$default` matches every branch except the default one. Pull request actions comment, review, merge, update the branch or retarget a stacked pull request, either as the automation owner's connected account or with the organization connection. Ask Agent can read pull requests and propose comments and reviews; with **Apply proposals automatically** it submits them, for example in the **Review new pull requests** and **Answer @agent on pull requests** templates. Text written by automations or Agent never triggers comment automations again.

Execution profiles can use any repository added under **Settings → Git**, including private, GitHub Enterprise and GitLab repositories. The repository broker fetches them with the organization connection, so sandboxes never see the token. Public github.com repositories work without a connection. **Start AI task** also runs on pull request triggers: the task works on the pull request's head commit with the instructions and done criteria of the action, for example in the **Fix failing pull request checks with an AI task** template. It needs an execution profile for the pull request's repository, and it counts as outdated once the pull request gets new commits, is merged or is closed.

Actions run with the owner's permissions; Ask Agent runs as the person who triggered the event when there is one, so its answers never exceed that person's access. Agent can post its answer as a comment and apply its proposals automatically. An automation's own changes do not trigger it again, chains stop after three automations, and each automation has a daily run limit. A webhook automation shows its address once; POST JSON to it, and include `"issue": "PLAT-12"` to run it on an issue. Connected apps can list and run automations and talk to Agent with the MCP tools `list_automations`, `run_automation`, `ask_agent`, `get_agent_conversation` and `apply_agent_proposal`.

## Releases

**Releases** turns shipped work into launch content and publishes it. Under **Products**, administrators define each product's brand kit (colors, logo, voice, audience, hashtags, call to action), the teams whose completed issues count as shipped, a sandbox brief that explains how to run the product with mock data, and its channels: LinkedIn (a member profile or company page), Reddit (one or more subreddits with post type and flair) and webhooks (Slack, Discord or JSON). Each channel has its own writing rules, media format and approval requirement.

A release collects the product's completed issues since the previous release and adds a draft post for every enabled channel. **Write with Agent** drafts the notes, one native post per channel and branded visuals using the product voice and channel rules. **Media** holds uploads, branded visuals rendered from four templates (announcement, feature spotlight, highlights, quote) in LinkedIn and video sizes, and videos composed from screenshots and recordings with intro and outro cards. **Capture in sandbox** writes a brief with a 24-hour upload link that an agent, for example on a linked client, uses to upload screenshots and recordings with `curl`. Posts are approved, then scheduled or published; every Reddit subreddit is delivered and retried separately, so retries never post twice. Owners and administrators publish; enable **Members can schedule and publish posts** on a product to let members publish. The **Prepare release** automation action and the MCP tools `create_release`, `write_release_content`, `change_release_post`, `launch_release` and `create_release_visual` automate the same flow.

Under **Connections**, add the LinkedIn and Reddit app credentials (copy the shown redirect URL into the app) and connect accounts. Posting to LinkedIn company pages needs the Community Management API. Video composition needs `ffmpeg`; the image includes it, and `MACHDOCH_CLOUD_FFMPEG` overrides the executable.

## AI activity and Mimorii

**AI activity** lists what the AI did: Agent answers, questions and proposals, task state changes, runner steps and model calls with model, tokens and duration. Members see their own Agent activity and tasks of teams they can access; owners and administrators see everything. Entries are kept for 90 days.

Connected clients are tracked too: about every 30 seconds Cloud reads each connected client's status and records task starts and outcomes with the failure reason and model, scheduled job and RALPH run results, runtime, scheduler, RALPH and instruction errors and their recovery, providers becoming unavailable, and clients disconnecting or reconnecting. Prompts are not recorded. Only owners and administrators see client activity; open it from **AI activity → Clients** or a device's **Activity** button.

To also track this activity in [Mimorii](https://mimorii.app), create a log source in Mimorii and add its token under **Settings → Mimorii**. Cloud sends each entry once as a log line labeled `service="machdoch-cloud"` and `activity` (`agent`, `task`, `step`, `model` or `client`; client entries also carry `device`), retries automatically when Mimorii is unreachable, and sends only activity recorded while the connection is enabled. Use a self-hosted Mimorii by entering its HTTPS address.

## Source

```bash
pnpm build:cloud
pnpm start:cloud
```

Use the same PostgreSQL environment variable. The application performs schema migrations before listening. The Cloud migration tests exercise organization/device preservation, encrypted data, rollback, conflicting destinations and interrupted cleanup; remote API and gateway tests cover authentication, revocation and reconnect behavior.

After building, `pnpm --filter @machdoch/cloud verify:cloud:cutover` checks browser setup and client controls. `pnpm --filter @machdoch/cloud verify:cloud:migration` rehearses a SQLite upgrade against PostgreSQL. These checks create and remove their own databases on the configured test server and require Chrome, OpenSSL, and permission to create databases.
