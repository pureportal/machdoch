import { noRevisionChange } from "@machdoch/fleet-protocol/cloud-execution";
import { z } from "zod";
import {
  automationActionSchema,
  automationInputSchema,
  automationTriggerSchema,
  type AutomationAction,
  type AutomationInput,
  type AutomationTrigger,
  type CloudAutomation,
} from "../../../lib/cloud-automation-contract";
import { automationVariableNames } from "../../../lib/automation-text";
import { holderCan } from "../../../lib/cloud-permissions";
import { channelKindLabels } from "../../../lib/cloud-release-contract";
import { issueFilterConditionSchema } from "../../../lib/issue-filter-model";
import { lessonTitleKey } from "../loops/loop-lessons";
import { sameDefinition } from "../loops/loop-trials";
import { AgentLookupError } from "./agent-workspace";
import { agentTool, type AgentTool } from "./agent-tool";
import { field, pendingOutput, reference } from "./agent-proposal-helpers";
import type { CloudAgentSession } from "./agent-tools";

const automationReference = reference.describe("Automation name or ID.");
const automationLink = (id: string) => `/cloud/automations/${id}`;

interface AutomationNames {
  statuses: Map<string, string>;
  labels: Map<string, string>;
  members: Map<string, string>;
  products: Map<string, string>;
  automations: Map<string, string>;
  projects: Map<string, string>;
}

async function automationNames(
  session: CloudAgentSession,
  teamId: string,
): Promise<AutomationNames> {
  const { actor, services, workspace } = session;
  const [labels, products, automations] = await Promise.all([
    services.labels.list(actor, teamId),
    services.products.list(actor),
    services.automations.list(actor),
  ]);
  return {
    statuses: new Map(
      workspace.statuses(teamId).map((status) => [status.id, status.name]),
    ),
    labels: new Map(labels.map((label) => [label.id, label.name])),
    members: new Map(
      workspace.snapshot.members.map((member) => [member.id, member.name]),
    ),
    products: new Map(products.map((product) => [product.id, product.name])),
    automations: new Map(
      automations.map((automation) => [automation.id, automation.name]),
    ),
    projects: new Map(
      workspace.snapshot.projects.map((project) => [project.id, project.name]),
    ),
  };
}

function names(map: Map<string, string>, ids: string[]): string {
  return ids.map((id) => map.get(id) ?? "unavailable").join(" or ");
}

function describeTrigger(
  trigger: AutomationTrigger,
  lookup: AutomationNames,
): string {
  switch (trigger.kind) {
    case "issue_created":
      return "An issue is created";
    case "status_changed":
      return trigger.statusIds.length
        ? `Status changes to ${names(lookup.statuses, trigger.statusIds)}`
        : "Status changes";
    case "priority_changed":
      return trigger.priorities.length
        ? `Priority changes to ${trigger.priorities.join(" or ")}`
        : "Priority changes";
    case "assignee_changed":
      return "Assignee changes";
    case "label_added":
      return trigger.labelIds.length
        ? `${names(lookup.labels, trigger.labelIds)} is added`
        : "A label is added";
    case "comment_created":
      return trigger.contains
        ? `A comment mentions “${trigger.contains}”`
        : "A comment is added";
    case "pull_request_changed":
      return trigger.stages.length
        ? `A pull request is ${trigger.stages.join(" or ")}`
        : "A pull request changes";
    case "git_event": {
      const filters = [
        trigger.repositoryIds.length
          ? `in ${trigger.repositoryIds.length} ${trigger.repositoryIds.length === 1 ? "repository" : "repositories"}`
          : "",
        trigger.branches.length ? `on ${trigger.branches.join(", ")}` : "",
        trigger.headBranches.length
          ? `from ${trigger.headBranches.join(", ")}`
          : "",
        trigger.actors.length ? `by ${trigger.actors.join(" or ")}` : "",
        trigger.contains ? `mentioning “${trigger.contains}”` : "",
      ].filter(Boolean);
      return [
        `Repository event ${trigger.events.join(" or ")}`,
        ...filters,
      ].join(" ");
    }
    case "schedule":
      return `${trigger.frequency === "weekly" ? `Weekly on day ${trigger.weekday}` : trigger.frequency[0]!.toUpperCase() + trigger.frequency.slice(1)} at ${trigger.time} (${trigger.timeZone})${trigger.forEachIssue ? " for each matching issue" : ""}`;
    case "release_created":
      return trigger.productIds.length
        ? `A ${names(lookup.products, trigger.productIds)} release is created`
        : "A release is created";
    case "automation_finished":
      return `${trigger.automationIds.length ? names(lookup.automations, trigger.automationIds) : "Another automation of the team"} finishes as ${trigger.outcomes.join(" or ")}`;
    case "webhook":
      return trigger.source
        ? `${trigger.source.eventTypes.join(" or ")} arrives from an integration`
        : "Its webhook is called";
    case "manual":
      return "Someone runs it";
    case "issue_triaged":
      return "An issue enters triage";
    case "project_event":
      return `A project is ${trigger.events.join(" or ")}`;
    case "cycle_event":
      return `A cycle is ${trigger.events.join(" or ")}`;
    case "source_event":
      return `A ${trigger.source} event arrives${trigger.contains ? ` mentioning “${trigger.contains}”` : ""}`;
    case "client_event":
      return `A client reports ${trigger.events.map((event) => (event === "file_changed" ? "a file change" : "it came online")).join(" or ")}`;
    case "release_event":
      return `A release is deployed${trigger.pipelineIds.length ? ` by ${trigger.pipelineIds.length} pipeline${trigger.pipelineIds.length === 1 ? "" : "s"}` : ""}`;
  }
}

function describeAction(
  action: AutomationAction,
  lookup: AutomationNames,
): string {
  switch (action.kind) {
    case "set_status":
      return `Set status to ${names(lookup.statuses, [action.statusId])}`;
    case "set_priority":
      return `Set priority to ${action.priority}`;
    case "assign":
      return action.assignee === "trigger_actor"
        ? "Assign whoever triggered it"
        : action.assignee === "unassigned"
          ? "Unassign"
          : `Assign ${names(lookup.members, [action.assignee])}`;
    case "add_labels":
      return `Add ${names(lookup.labels, action.labelIds)}`;
    case "remove_labels":
      return `Remove ${names(lookup.labels, action.labelIds)}`;
    case "comment":
      return "Add a comment";
    case "create_issue":
      return `Create ${action.subIssue ? "sub-issue" : "issue"} “${action.title}”`;
    case "ask_agent":
      return `Ask Agent${action.applyProposals ? " and apply its proposals" : ""}`;
    case "delegate":
      return "Start an AI task";
    case "prepare_release":
      return `Prepare ${names(lookup.products, [action.productId])} release ${action.version}${action.providerId ? " written by Agent" : ""}`;
    case "write_release_posts": {
      const channels = action.channelKinds.length
        ? action.channelKinds
            .map((kind) => channelKindLabels[kind])
            .join(" and ")
        : "every channel";
      return action.minimumChanges
        ? `Agent writes the ${channels} posts once ${action.minimumChanges} ${action.measure === "points" ? "estimate points" : "issues"} shipped since the last post`
        : `Agent writes the ${channels} posts`;
    }
    case "send_webhook":
      return `Send a webhook to ${new URL(action.url).hostname}`;
    case "write_project_updates":
      return `Agent writes Pulse updates for ${action.projectIds.length ? names(lookup.projects, action.projectIds) : "the team's active projects"}`;
    case "run_automation":
      return `Run ${names(lookup.automations, [action.automationId])}`;
    case "set_automation_enabled":
      return `${action.enabled ? "Turn on" : "Pause"} ${names(lookup.automations, [action.automationId])}`;
    case "start_client_session":
      return `Start "${action.title}" on a client${action.goal ? " in goal mode" : ""}`;
    case "git_comment":
      return `Comment on the pull request as the owner`;
    case "git_review":
      return `${action.decision === "approve" ? "Approve" : action.decision === "request_changes" ? "Request changes on" : "Review"} the pull request as the owner`;
    case "git_merge":
      return `${action.method[0]!.toUpperCase()}${action.method.slice(1)} merge the pull request as the owner`;
    case "git_update_branch":
      return `Update the pull request branch as the owner`;
    case "git_retarget":
      return `Retarget the stacked pull request onto its merged base as the owner`;
    case "request_input":
      return `Ask for input and store it as ${action.key}`;
    case "goal":
      return `Work toward a goal for up to ${action.maxIterations} iteration${action.maxIterations === 1 ? "" : "s"}`;
    case "fan_out":
      return `Run ${names(lookup.automations, [action.automationId])} for each matching issue, ${action.concurrency} at a time`;
    case "remember":
      return `Remember ${action.key}`;
    case "append_document_section":
      return `Append “${action.heading}” to a document`;
    case "notify":
      return `Notify ${action.channel === "email" ? action.target : action.channel[0]!.toUpperCase() + action.channel.slice(1)}`;
    case "call_tool":
      return `Run ${action.tool} in ${action.app}`;
  }
}

function summary(automation: CloudAutomation, lookup: AutomationNames) {
  return {
    when: describeTrigger(automation.trigger, lookup),
    conditions: automation.conditions.length,
    then: automation.actions.map((action) => describeAction(action, lookup)),
  };
}

async function resolveAutomation(
  session: CloudAgentSession,
  value: string,
): Promise<CloudAutomation> {
  const key = value.trim().toLowerCase();
  const automations = await session.services.automations.list(session.actor);
  const match =
    automations.find((entry) => entry.id === value.trim()) ??
    automations.find((entry) => entry.name.toLowerCase() === key);
  if (!match)
    throw new AgentLookupError(
      `No automation matches ${value}. Automations: ${automations.map((entry) => entry.name).join(", ") || "none"}.`,
    );
  return match;
}

async function proposeTrial(
  session: CloudAgentSession,
  current: CloudAutomation | null,
  automation: AutomationInput,
  lookup: AutomationNames,
  input: { reason?: string; expectedEffect?: string; evidenceRuns?: string[] },
) {
  if (!current)
    throw new AgentLookupError("Create the automation before trying a change.");
  if (current.ownerId !== session.actor.userId)
    throw new AgentLookupError(
      `Only ${current.ownerName} can try changes to ${current.name}.`,
    );
  if (!sameDefinition(current.trigger, automation.trigger))
    throw new AgentLookupError(
      "A trial replays earlier runs, so keep the trigger unchanged.",
    );
  const runs = await session.services.automations.runs(session.actor, {
    automationId: current.id,
  });
  const known = new Set(runs.map((run) => run.id));
  const unknown = (input.evidenceRuns ?? []).filter((id) => !known.has(id));
  if (unknown.length)
    throw new AgentLookupError(
      `${current.name} has no runs with the IDs ${unknown.join(", ")}.`,
    );
  return {
    output: pendingOutput,
    label: `Proposed a trial of changes to ${current.name}`,
    proposal: {
      kind: "automation_trial" as const,
      title: `Try changes · ${automation.name}`,
      fields: [
        ...field(
          "Then",
          automation.actions
            .map(
              (action, index) =>
                `${index + 1}. ${describeAction(action, lookup)}`,
            )
            .join("\n"),
        ),
        ...field("Runs per day", String(automation.dailyLimit)),
        ...field("Why", input.reason),
        ...field("Expected", input.expectedEffect),
      ],
      automationId: current.id,
      revision: current.revision,
      automation,
      change: { reason: input.reason!, expectedEffect: input.expectedEffect! },
      evidenceRunIds: [...new Set(input.evidenceRuns ?? [])],
    },
  };
}

export const automationTools: AgentTool[] = [
  agentTool({
    name: "list_automations",
    description:
      "List the workspace's automations with their trigger, actions, owner, state and recent activity.",
    schema: z.strictObject({
      team: reference.optional().describe("Team key or name."),
    }),
    async run(session, input) {
      const team = input.team ? session.workspace.team(input.team) : undefined;
      const automations = await session.services.automations.list(
        session.actor,
        { teamId: team?.id },
      );
      const lookups = new Map<string, AutomationNames>();
      const output = [];
      for (const automation of automations) {
        if (!lookups.has(automation.teamId))
          lookups.set(
            automation.teamId,
            await automationNames(session, automation.teamId),
          );
        output.push({
          name: automation.name,
          id: automation.id,
          link: automationLink(automation.id),
          team: session.workspace.teamById(automation.teamId)?.key ?? null,
          owner: automation.ownerName,
          ownedByYou: automation.ownerId === session.actor.userId,
          enabled: automation.enabled,
          ...summary(automation, lookups.get(automation.teamId)!),
          runsToday: automation.runsToday,
          lastRunAt: automation.lastRunAt,
          error: automation.error,
        });
      }
      return {
        output,
        label: `Listed ${automations.length} automation${automations.length === 1 ? "" : "s"}`,
        entities: automations.map((automation) => ({
          kind: "loop",
          id: automation.id,
          label: automation.name,
        })),
      };
    },
  }),
  agentTool({
    name: "get_automation",
    description:
      "Read an automation's full definition with IDs, its revision, its 10 latest runs, its 10 latest changes with their reasons, expected effects and run outcomes, and its lessons with every version's run outcomes per harness and model, including retired lessons. Read it before proposing a change or a lesson.",
    schema: z.strictObject({ automation: automationReference }),
    async run(session, input) {
      const automation = await resolveAutomation(session, input.automation);
      const [lookup, runs, loop] = await Promise.all([
        automationNames(session, automation.teamId),
        session.services.automations.runs(session.actor, {
          automationId: automation.id,
        }),
        session.services.loops.get(session.actor, automation.id),
      ]);
      return {
        output: {
          id: automation.id,
          link: automationLink(automation.id),
          team: session.workspace.teamById(automation.teamId)?.key ?? null,
          owner: automation.ownerName,
          ownedByYou: automation.ownerId === session.actor.userId,
          enabled: automation.enabled,
          error: automation.error,
          ...summary(automation, lookup),
          definition: {
            name: automation.name,
            trigger: automation.trigger,
            conditions: automation.conditions,
            actions: automation.actions,
            dailyLimit: automation.dailyLimit,
          },
          runs: runs.slice(0, 10).map((run) => ({
            id: run.id,
            state: run.state,
            trigger: run.trigger,
            issue: run.issueIdentifier,
            createdAt: run.createdAt.slice(0, 16),
            steps: run.steps.map((step) => `${step.state}: ${step.detail}`),
            error: run.error,
          })),
          changes: loop.revisions.slice(0, 10).map((revision) => ({
            revision: revision.revision,
            createdAt: revision.createdAt.slice(0, 16),
            reason: revision.reason,
            expectedEffect: revision.expectedEffect,
            modelChanged: revision.executorChanged,
            successDropped: revision.successDropped,
            runs: revision.runs,
            succeededRuns: revision.succeededRuns,
            finishedRuns: revision.finishedRuns,
            runsNeedingInput: revision.attentionRuns,
          })),
          lessons: loop.lessons.map((lesson) => ({
            title: lesson.title,
            version: lesson.version,
            retired: lesson.retired,
            retiredReason: lesson.retiredReason || undefined,
            versions: lesson.versions.map((entry) => ({
              version: entry.version,
              content: entry.content,
              reason: entry.reason,
              outcomes: entry.attempts.map(
                (attempt) =>
                  `${attempt.harness}${attempt.model ? `/${attempt.model}` : ""}: ${attempt.succeededRuns} of ${attempt.finishedRuns} finished runs succeeded`,
              ),
            })),
          })),
        },
        label: `Read automation ${automation.name}`,
        entities: [{ kind: "loop", id: automation.id, label: automation.name }],
      };
    },
  }),
  agentTool({
    name: "get_automation_options",
    description:
      "Read the IDs needed to build an automation for a team: statuses, labels, members, projects, other automations (to chain, run, pause or watch them), execution profiles, AI models, products with their channels and template variables. For start_client_session, take the client ID and workspace root from list_clients.",
    schema: z.strictObject({ team: reference.describe("Team key or name.") }),
    async run(session, input) {
      const { actor, services, workspace } = session;
      const team = workspace.team(input.team);
      const [labels, providers, profiles, products, automations] =
        await Promise.all([
          services.labels.list(actor, team.id),
          services.providers.list(actor),
          services.profiles.list(actor),
          services.products.list(actor),
          services.automations.list(actor),
        ]);
      const channels = await Promise.all(
        products.map((product) => services.products.get(actor, product.id)),
      );
      return {
        output: {
          team: { id: team.id, key: team.key },
          statuses: workspace.statuses(team.id).map((status) => ({
            id: status.id,
            name: status.name,
            category: status.category,
          })),
          labels: labels
            .filter((label) => !label.archived)
            .map((label) => ({ id: label.id, name: label.name })),
          members: workspace.snapshot.members.map((member) => ({
            id: member.id,
            name: member.name,
          })),
          projects: workspace.snapshot.projects
            .filter((project) => project.teamId === team.id)
            .map((project) => ({
              id: project.id,
              name: project.name,
              status: project.status,
            })),
          automations: automations.map((automation) => ({
            id: automation.id,
            name: automation.name,
            team: workspace.teamById(automation.teamId)?.key ?? null,
            enabled: automation.enabled,
          })),
          models: providers.providers.flatMap((provider) =>
            provider.models.map((model) => ({
              providerId: provider.id,
              model,
              provider: provider.name,
            })),
          ),
          conversationModel: session.model,
          executionProfiles: profiles
            .filter((profile) => profile.teamId === team.id && profile.enabled)
            .map((profile) => ({ id: profile.id, name: profile.name })),
          products: channels.map(({ product, channels: entries }) => ({
            id: product.id,
            name: product.name,
            channels: entries.map((channel) => ({
              name: channel.name,
              kind: channel.kind,
              enabled: channel.enabled,
            })),
          })),
          variables: automationVariableNames.map((name) => `{{${name}}}`),
          canSendWebhooks: holderCan(
            workspace.snapshot.actor,
            "settings.manage",
          ),
        },
        label: `Read automation options for ${team.key}`,
      };
    },
  }),
  agentTool({
    name: "propose_automation",
    description:
      "Propose a new automation, or a change to one you own (pass automation). Send the complete definition; read the current one with get_automation and the IDs with get_automation_options first. Nothing changes until the user confirms. Set trial to replay a change on up to 5 recent finished runs without posting, notifying or delivering anything; the user publishes it after comparing the results.",
    schema: z.strictObject({
      automation: automationReference
        .optional()
        .describe("Automation to change. Omit to create one."),
      team: reference
        .optional()
        .describe("Team key or name. Required for new automations."),
      name: z.string().trim().min(1).max(120),
      trigger: automationTriggerSchema,
      conditions: z
        .array(issueFilterConditionSchema)
        .max(10)
        .optional()
        .describe("Issue filters the triggering issue must match."),
      actions: z.array(automationActionSchema).min(1).max(10),
      dailyLimit: z.number().int().min(1).max(1000).optional(),
      enabled: z.boolean().optional(),
      reason: z
        .string()
        .trim()
        .max(1_000)
        .optional()
        .describe(
          "Why the automation should change, citing the runs or earlier changes this addresses. Required when changing an automation.",
        ),
      expectedEffect: z
        .string()
        .trim()
        .max(1_000)
        .optional()
        .describe(
          "What later runs should show if the change works. Required when changing an automation.",
        ),
      trial: z
        .boolean()
        .optional()
        .describe(
          "Try the change on earlier runs before publishing it. Keeps the trigger.",
        ),
      evidenceRuns: z
        .array(z.string().trim().min(1))
        .max(50)
        .optional()
        .describe(
          "IDs from get_automation of the runs your reason cites. A trial replays other runs, so the result is not judged on the runs that motivated it.",
        ),
    }),
    async run(session, input) {
      const { workspace } = session;
      const current = input.automation
        ? await resolveAutomation(session, input.automation)
        : null;
      if (!current && !input.team)
        throw new AgentLookupError("Choose the team for the new automation.");
      if (current && (!input.reason || !input.expectedEffect))
        throw new AgentLookupError(
          "Explain why the automation should change and what later runs should show.",
        );
      const teamId = current?.teamId ?? workspace.team(input.team!).id;
      const parsed = automationInputSchema.safeParse({
        name: input.name,
        teamId,
        trigger: input.trigger,
        conditions: input.conditions ?? [],
        actions: input.actions,
        dailyLimit: input.dailyLimit ?? current?.dailyLimit ?? 100,
      });
      if (!parsed.success)
        throw new AgentLookupError(
          parsed.error.issues
            .map(
              (issue) => `${issue.path.join(".") || "input"}: ${issue.message}`,
            )
            .join(" "),
        );
      const automation: AutomationInput = parsed.data;
      await session.services.automations.validate(
        session.actor,
        automation,
        current?.id ?? null,
      );
      const lookup = await automationNames(session, teamId);
      if (input.trial)
        return proposeTrial(session, current, automation, lookup, input);
      if (input.evidenceRuns?.length)
        throw new AgentLookupError("Cite evidence runs only for a trial.");
      const enabled = input.enabled ?? current?.enabled ?? true;
      return {
        output: pendingOutput,
        label: current
          ? `Proposed changes to ${current.name}`
          : `Proposed automation ${automation.name}`,
        proposal: {
          kind: "automation",
          title: current
            ? `Edit automation · ${automation.name}`
            : `New automation · ${automation.name}`,
          fields: [
            ...field("Team", workspace.teamById(teamId)?.key),
            ...field("When", describeTrigger(automation.trigger, lookup)),
            ...field(
              "If",
              automation.conditions.length
                ? `${automation.conditions.length} issue filter${automation.conditions.length === 1 ? "" : "s"}`
                : null,
            ),
            ...field(
              "Then",
              automation.actions
                .map(
                  (action, index) =>
                    `${index + 1}. ${describeAction(action, lookup)}`,
                )
                .join("\n"),
            ),
            ...field("Runs per day", String(automation.dailyLimit)),
            ...field("State", enabled ? null : "Paused"),
            ...field("Why", current ? input.reason : null),
            ...field("Expected", current ? input.expectedEffect : null),
          ],
          automationId: current?.id ?? null,
          revision: current?.revision ?? null,
          automation,
          enabled,
          change: current
            ? { reason: input.reason!, expectedEffect: input.expectedEffect! }
            : noRevisionChange,
        },
      };
    },
  }),
  agentTool({
    name: "propose_lesson",
    description:
      "Propose a lesson for an automation you own: guidance its runs read before acting. Reuse an existing lesson's exact title to revise it; set retire to stop runs from reading it. Cite the runs whose outcomes support it in reason. Read the automation with get_automation first. Nothing changes until the user confirms.",
    schema: z.strictObject({
      automation: automationReference,
      title: z.string().trim().min(1).max(200),
      content: z
        .string()
        .trim()
        .max(2_000)
        .optional()
        .describe("The guidance itself. Required unless retire is set."),
      reason: z
        .string()
        .trim()
        .min(1)
        .max(1_000)
        .describe("Which run outcomes support this lesson or its retirement."),
      retire: z.boolean().optional(),
    }),
    async run(session, input) {
      const automation = await resolveAutomation(session, input.automation);
      if (automation.ownerId !== session.actor.userId)
        throw new AgentLookupError(
          `Only ${automation.ownerName} can change the lessons of ${automation.name}.`,
        );
      const loop = await session.services.loops.get(
        session.actor,
        automation.id,
      );
      const key = lessonTitleKey(input.title);
      if (!key)
        throw new AgentLookupError("Name the lesson with letters or numbers.");
      const existing = loop.lessons.find(
        (lesson) => lessonTitleKey(lesson.title) === key,
      );
      const retire = input.retire ?? false;
      if (retire && !existing)
        throw new AgentLookupError(
          `${automation.name} has no lesson titled ${input.title}. Lessons: ${loop.lessons.map((lesson) => lesson.title).join(", ") || "none"}.`,
        );
      if (retire && existing!.retired)
        throw new AgentLookupError(`${existing!.title} is already retired.`);
      const current = existing?.versions.find(
        (entry) => entry.version === existing.version,
      );
      if (!retire && !input.content)
        throw new AgentLookupError("Write the lesson content.");
      if (!retire && !existing?.retired && current?.content === input.content)
        throw new AgentLookupError(
          `${existing!.title} already says this. Change the content or retire it.`,
        );
      const title = existing && retire ? existing.title : input.title;
      return {
        output: pendingOutput,
        label: retire
          ? `Proposed retiring ${title}`
          : `Proposed lesson ${title}`,
        proposal: {
          kind: "lesson",
          title: `${retire ? "Retire lesson" : !existing ? "New lesson" : existing.retired ? "Restore lesson" : "Revise lesson"} · ${automation.name}`,
          fields: [
            ...field("Lesson", title),
            ...field("Now", retire || !current ? null : current.content),
            ...field(
              retire ? "Content" : "Guidance",
              retire ? current?.content : input.content,
            ),
            ...field("Why", input.reason),
          ],
          automationId: automation.id,
          automationName: automation.name,
          lessonId: existing?.id ?? null,
          version: existing?.version ?? null,
          lessonTitle: title,
          content: retire ? (current?.content ?? "") : input.content!,
          reason: input.reason,
          retire,
        },
      };
    },
  }),
];
