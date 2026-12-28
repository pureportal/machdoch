import type { RevisionChange } from "@machdoch/fleet-protocol/cloud-execution";
import { createHash, randomUUID } from "node:crypto";
import { ConnectionNotFoundError } from "@pureportal/host";
import {
  generateSecret,
  verifyWebhook,
  WebhookVerificationError,
} from "@pureportal/webhooks";
import * as z from "zod";
import type { CloudActor, CloudTeam } from "../../../lib/cloud-contract";
import {
  actionNeedsManualIssue,
  type AutomationInput,
  type AutomationSecret,
  type AutomationTrigger,
  type AutomationWebhook,
  type CloudAutomation,
  type CloudAutomationRun,
} from "../../../lib/cloud-automation-contract";
import type { SettingsCipher } from "../../settings-crypto";
import { requireCredentialStorage } from "../credential-storage";
import type { CloudSenderSubscriptions } from "../integrations/sender-subscriptions";
import { nextScheduledRun } from "../../../lib/automation-schedule";
import type { LoopRejection } from "../../../lib/loop-guardrails";
import {
  checkRevision,
  CloudError,
  command,
  requireMembership,
  requireTeam,
  teamVisibility,
} from "../access";
import type { CloudDatabase, CloudSql } from "../database";
import { readIssue } from "../planning";
import {
  automationColumns,
  automationFrom,
  insertAutomationRun,
  issueMatchesConditions,
  readAutomation,
  readRuns,
  storedAutomationColumns,
  type StoredAutomation,
} from "./automation-records";
import { validateAutomation } from "./automation-validation";
import { createScheduledRuns } from "./automation-schedules";
import { recordLoopChange } from "../loops/loop-revisions";
import { requirePlanFeature } from "../plans/plan";

const maximumAutomationsPerTeam = 100;

export function hashWebhookToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

type WebhookSource = Extract<AutomationTrigger, { kind: "webhook" }>["source"];

interface WebhookSubscription {
  connectionId: string;
  subscriptionId: string;
}

function sourceOf(trigger: AutomationTrigger): WebhookSource {
  return trigger.kind === "webhook" ? trigger.source : null;
}

function webhookSecretContext(organizationId: string, id: string): Buffer {
  return Buffer.from(
    JSON.stringify({ kind: "cloud.automation.webhook", organizationId, id }),
  );
}

function nextRunAt(input: AutomationInput, enabled: boolean): Date | null {
  return enabled && input.trigger.kind === "schedule"
    ? new Date(nextScheduledRun(input.trigger, Date.now()))
    : null;
}

export function runRejected(rejection: LoopRejection | null): CloudError {
  return rejection
    ? new CloudError(429, `automation_${rejection.code}`, rejection.reason)
    : new CloudError(409, "automation_duplicate", "This run already started.");
}

function requireOwner(automation: CloudAutomation, actor: CloudActor): void {
  if (automation.ownerId !== actor.userId || actor.delegation)
    throw new CloudError(
      403,
      "automation_owner_required",
      "Only the automation owner can change it in the browser.",
    );
}

function requireManualAutomation(input: AutomationInput): void {
  if (
    sourceOf(input.trigger) ||
    input.actions.some((action) => action.kind === "call_tool")
  )
    throw new CloudError(
      422,
      "recipe_automation",
      "Integration steps come from recipes. Enable them in Integrations.",
    );
}

export async function writeAutomationDefinition(
  sql: CloudSql,
  actor: CloudActor,
  current: Pick<CloudAutomation, "id" | "teamId" | "enabled">,
  automation: AutomationInput,
  change: RevisionChange,
): Promise<void> {
  if (automation.teamId !== current.teamId)
    throw new CloudError(
      422,
      "automation_team",
      "An automation stays in its original team.",
    );
  requireManualAutomation(automation);
  const team = await requireTeam(
    sql,
    actor,
    current.teamId,
    "automations.edit",
  );
  await validateAutomation(sql, actor, team, automation);
  await sql.query(
    `UPDATE cloud_automations SET name=$3,trigger_kind=$4,trigger=$5,conditions=$6,actions=$7,daily_limit=$8,next_run_at=$9,
    webhook_receiver=CASE WHEN $4='webhook' THEN webhook_receiver END,webhook_secret=CASE WHEN $4='webhook' THEN webhook_secret END,
    error=NULL,revision=revision+1 WHERE organization_id=$1 AND id=$2`,
    [
      actor.organizationId,
      current.id,
      automation.name,
      automation.trigger.kind,
      JSON.stringify(automation.trigger),
      JSON.stringify(automation.conditions),
      JSON.stringify(automation.actions),
      automation.dailyLimit,
      nextRunAt(automation, current.enabled),
    ],
  );
  await recordLoopChange(sql, actor.organizationId, current.id, change);
}

export async function insertAutomation(
  sql: CloudSql,
  actor: CloudActor,
  team: CloudTeam,
  input: AutomationInput,
  enabled: boolean,
  recipeId: string | null = null,
): Promise<string> {
  await requirePlanFeature(sql, "loops");
  await validateAutomation(sql, actor, team, input);
  const id = randomUUID();
  await sql.query(
    `INSERT INTO cloud_automations (organization_id,id,team_id,owner_id,name,trigger_kind,trigger,conditions,actions,daily_limit,next_run_at,enabled,recipe_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      actor.organizationId,
      id,
      team.id,
      actor.userId,
      input.name,
      input.trigger.kind,
      JSON.stringify(input.trigger),
      JSON.stringify(input.conditions),
      JSON.stringify(input.actions),
      input.dailyLimit,
      nextRunAt(input, enabled),
      enabled,
      recipeId,
    ],
  );
  return id;
}

export class CloudAutomations {
  constructor(
    private readonly database: CloudDatabase,
    private readonly origin: string,
    private readonly wake: () => void,
    private readonly cipher: SettingsCipher | null,
    private readonly senders: CloudSenderSubscriptions,
  ) {}

  private async storeWebhook(
    sql: CloudSql,
    organizationId: string,
    id: string,
    receiver: string,
    secret: string,
    subscription: WebhookSubscription | null,
  ): Promise<void> {
    const cipher = await requireCredentialStorage(sql, this.cipher);
    await sql.query(
      "UPDATE cloud_automations SET webhook_receiver=$3,webhook_secret=$4,webhook_subscription=$5 WHERE organization_id=$1 AND id=$2",
      [
        organizationId,
        id,
        receiver,
        cipher.encrypt(
          Buffer.from(secret),
          webhookSecretContext(organizationId, id),
        ),
        subscription ? JSON.stringify(subscription) : null,
      ],
    );
  }

  private async issueWebhook(
    sql: CloudSql,
    organizationId: string,
    id: string,
  ): Promise<AutomationWebhook> {
    const receiver = randomUUID();
    const secret = generateSecret();
    await this.storeWebhook(sql, organizationId, id, receiver, secret, null);
    return { url: `${this.origin}/webhooks/${receiver}`, secret };
  }

  private async connectSource(
    actor: CloudActor,
    id: string,
    source: NonNullable<WebhookSource>,
  ): Promise<void> {
    const receiver = randomUUID();
    try {
      const created = await this.senders.subscribe(
        source.connectionId,
        `${this.origin}/webhooks/${receiver}`,
        source.eventTypes,
      );
      await this.database.transaction((sql) =>
        this.storeWebhook(
          sql,
          actor.organizationId,
          id,
          receiver,
          created.secret,
          { connectionId: source.connectionId, subscriptionId: created.id },
        ),
      );
    } catch (error) {
      await this.deleteRow(actor.organizationId, id);
      throw error;
    }
  }

  private async unsubscribe(
    subscription: WebhookSubscription | null,
  ): Promise<void> {
    if (!subscription) return;
    try {
      await this.senders.unsubscribe(
        subscription.connectionId,
        subscription.subscriptionId,
      );
    } catch (error) {
      if (!(error instanceof ConnectionNotFoundError)) throw error;
    }
  }

  private async deleteRow(organizationId: string, id: string): Promise<void> {
    await this.database.transaction((sql) =>
      sql.query(
        "DELETE FROM cloud_automations WHERE organization_id=$1 AND id=$2",
        [organizationId, id],
      ),
    );
  }

  list(
    actor: CloudActor,
    filters: { teamId?: string } = {},
  ): Promise<CloudAutomation[]> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      return (
        await sql.query<CloudAutomation & Record<string, unknown>>(
          `SELECT ${automationColumns} FROM ${automationFrom} WHERE a.organization_id=$1 AND ${teamVisibility}
          AND ($3::uuid IS NULL OR a.team_id=$3) ORDER BY a.created_at DESC,a.id LIMIT 500`,
          [actor.organizationId, actor.userId, filters.teamId ?? null],
        )
      ).rows;
    });
  }

  get(actor: CloudActor, id: string): Promise<CloudAutomation> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      return readAutomation(sql, actor, id);
    });
  }

  runs(
    actor: CloudActor,
    filters: { automationId?: string; issueId?: string },
  ): Promise<CloudAutomationRun[]> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      if (filters.issueId) await readIssue(sql, actor, filters.issueId);
      return readRuns(sql, actor, filters);
    });
  }

  forIssue(actor: CloudActor, issueId: string): Promise<CloudAutomation[]> {
    return this.database.transaction(async (sql) => {
      const issue = await readIssue(sql, actor, issueId);
      return (
        await sql.query<CloudAutomation & Record<string, unknown>>(
          `SELECT ${automationColumns} FROM ${automationFrom} WHERE a.organization_id=$1 AND ${teamVisibility}
          AND a.team_id=$3 AND a.enabled AND a.trigger_kind='manual' ORDER BY lower(a.name),a.id`,
          [actor.organizationId, actor.userId, issue.teamId],
        )
      ).rows;
    });
  }

  validate(
    actor: CloudActor,
    input: AutomationInput,
    automationId: string | null,
  ): Promise<CloudAutomation | null> {
    if (actor.delegation)
      throw new CloudError(
        403,
        "automation_owner_required",
        "Create automations in the browser.",
      );
    return this.database.transaction(async (sql) => {
      const current = automationId
        ? await readAutomation(sql, actor, automationId)
        : null;
      if (current) {
        requireOwner(current, actor);
        if (current.teamId !== input.teamId)
          throw new CloudError(
            422,
            "automation_team",
            "An automation stays in its original team.",
          );
      }
      const team = await requireTeam(
        sql,
        actor,
        input.teamId,
        "automations.edit",
      );
      await validateAutomation(sql, actor, team, input);
      return current;
    });
  }

  create(
    actor: CloudActor,
    key: string,
    input: AutomationInput,
  ): Promise<AutomationSecret> {
    if (actor.delegation)
      throw new CloudError(
        403,
        "automation_owner_required",
        "Create automations in the browser.",
      );
    requireManualAutomation(input);
    return this.database.transaction(async (sql) => {
      const team = await requireTeam(
        sql,
        actor,
        input.teamId,
        "automations.edit",
      );
      return command(
        sql,
        actor,
        key,
        { kind: "automation.create", input },
        async () => {
          const count = (
            await sql.query<{ count: number }>(
              "SELECT count(*)::integer AS count FROM cloud_automations WHERE organization_id=$1 AND team_id=$2",
              [actor.organizationId, team.id],
            )
          ).rows[0]!.count;
          if (count >= maximumAutomationsPerTeam)
            throw new CloudError(
              409,
              "automation_limit",
              `This team has reached its limit of ${maximumAutomationsPerTeam} automations.`,
            );
          const id = await insertAutomation(sql, actor, team, input, true);
          return {
            id,
            webhook:
              input.trigger.kind === "webhook"
                ? await this.issueWebhook(sql, actor.organizationId, id)
                : null,
          };
        },
      );
    });
  }

  async createFromRecipe(
    actor: CloudActor,
    recipeId: string,
    input: AutomationInput,
  ): Promise<string> {
    const id = await this.database.transaction(async (sql) => {
      const team = await requireTeam(
        sql,
        actor,
        input.teamId,
        "automations.edit",
      );
      return insertAutomation(sql, actor, team, input, true, recipeId);
    });
    const source = sourceOf(input.trigger);
    if (source) await this.connectSource(actor, id, source);
    return id;
  }

  recipeAutomations(organizationId: string): Promise<string[]> {
    return this.database.transaction(async (sql) =>
      (
        await sql.query<{ recipeId: string }>(
          `SELECT recipe_id AS "recipeId" FROM cloud_automations WHERE organization_id=$1 AND recipe_id IS NOT NULL`,
          [organizationId],
        )
      ).rows.map((row) => row.recipeId),
    );
  }

  async removeRecipe(actor: CloudActor, recipeId: string): Promise<void> {
    const id = await this.database.transaction(
      async (sql) =>
        (
          await sql.query<{ id: string }>(
            "SELECT id FROM cloud_automations WHERE organization_id=$1 AND recipe_id=$2",
            [actor.organizationId, recipeId],
          )
        ).rows[0]?.id,
    );
    if (id) await this.remove(actor, id);
  }

  async removeForConnection(connectionId: string): Promise<void> {
    const affected = await this.database.transaction(
      async (sql) =>
        (
          await sql.query<{
            organizationId: string;
            id: string;
            subscription: WebhookSubscription | null;
          }>(
            `SELECT organization_id AS "organizationId",id,webhook_subscription AS subscription FROM cloud_automations
            WHERE trigger->'source'->>'connectionId'=$1
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(actions) action WHERE action->>'connectionId'=$1)`,
            [connectionId],
          )
        ).rows,
    );
    for (const automation of affected) {
      await this.unsubscribe(automation.subscription);
      await this.deleteRow(automation.organizationId, automation.id);
    }
  }

  update(
    actor: CloudActor,
    key: string,
    id: string,
    input: {
      revision: number;
      automation: AutomationInput;
      change: RevisionChange;
    },
  ): Promise<AutomationSecret> {
    return this.database.transaction(async (sql) => {
      const current = await readAutomation(sql, actor, id, true);
      requireOwner(current, actor);
      return command(
        sql,
        actor,
        key,
        { kind: "automation.update", id, input },
        async () => {
          checkRevision(current.revision, input.revision);
          const automation = input.automation;
          await writeAutomationDefinition(
            sql,
            actor,
            current,
            automation,
            input.change,
          );
          return {
            id,
            webhook:
              automation.trigger.kind === "webhook" &&
              !current.webhookConfigured
                ? await this.issueWebhook(sql, actor.organizationId, id)
                : null,
          };
        },
      );
    });
  }

  setEnabled(
    actor: CloudActor,
    key: string,
    id: string,
    input: { revision: number; enabled: boolean },
  ): Promise<{ id: string }> {
    return this.database.transaction(async (sql) => {
      const current = await readAutomation(sql, actor, id, true);
      if (input.enabled || current.ownerId === actor.userId)
        requireOwner(current, actor);
      else await requireMembership(sql, actor, "teams.manage");
      return command(
        sql,
        actor,
        key,
        { kind: "automation.state", id, input },
        async () => {
          checkRevision(current.revision, input.revision);
          if (input.enabled) {
            await requirePlanFeature(sql, "loops");
            const team = await requireTeam(
              sql,
              actor,
              current.teamId,
              "automations.edit",
            );
            await validateAutomation(sql, actor, team, current);
          }
          await sql.query(
            "UPDATE cloud_automations SET enabled=$3,next_run_at=$4,error=NULL,revision=revision+1 WHERE organization_id=$1 AND id=$2",
            [
              actor.organizationId,
              id,
              input.enabled,
              nextRunAt(current, input.enabled),
            ],
          );
          return { id };
        },
      );
    });
  }

  async remove(actor: CloudActor, id: string): Promise<void> {
    const subscription = await this.database.transaction(async (sql) => {
      const current = await readAutomation(sql, actor, id, true);
      if (current.ownerId === actor.userId) requireOwner(current, actor);
      else await requireMembership(sql, actor, "teams.manage");
      return (
        await sql.query<{ subscription: WebhookSubscription | null }>(
          "SELECT webhook_subscription AS subscription FROM cloud_automations WHERE organization_id=$1 AND id=$2",
          [actor.organizationId, id],
        )
      ).rows[0]!.subscription;
    });
    await this.unsubscribe(subscription);
    await this.deleteRow(actor.organizationId, id);
  }

  rotateWebhook(actor: CloudActor, id: string): Promise<AutomationWebhook> {
    return this.database.transaction(async (sql) => {
      const current = await readAutomation(sql, actor, id, true);
      requireOwner(current, actor);
      if (current.trigger.kind !== "webhook" || current.trigger.source)
        throw new CloudError(
          409,
          "webhook_unavailable",
          "Only webhook automations without a source app have their own address.",
        );
      return this.issueWebhook(sql, actor.organizationId, id);
    });
  }

  async run(
    actor: CloudActor,
    key: string,
    id: string,
    input: { issueId: string | null },
  ): Promise<{ runIds: string[] }> {
    const result = await this.database.transaction(async (sql) => {
      await requireMembership(sql, actor, "automations.edit");
      const automation = await readAutomation(sql, actor, id, true);
      await requireTeam(sql, actor, automation.teamId, "automations.edit");
      return command(
        sql,
        actor,
        key,
        { kind: "automation.run", id, input },
        async () => {
          if (!automation.enabled)
            throw new CloudError(
              409,
              "automation_disabled",
              "Enable the automation before running it.",
            );
          const owner = {
            organizationId: actor.organizationId,
            userId: automation.ownerId,
          };
          if (automation.trigger.kind === "schedule")
            return {
              runIds: await createScheduledRuns(
                sql,
                owner,
                automation,
                `manual:${key}`,
                actor.userId,
              ),
            };
          if (automation.trigger.kind !== "manual")
            throw new CloudError(
              409,
              "automation_not_manual",
              "This automation runs on its trigger.",
            );
          if (input.issueId) {
            const issue = await readIssue(sql, actor, input.issueId);
            if (issue.teamId !== automation.teamId)
              throw new CloudError(
                422,
                "automation_team",
                "Choose an issue of the automation's team.",
              );
            if (
              !(await issueMatchesConditions(sql, owner, automation, issue.id))
            )
              throw new CloudError(
                409,
                "automation_conditions",
                "This issue does not match the automation's conditions.",
              );
          } else if (automation.actions.some(actionNeedsManualIssue))
            throw new CloudError(
              422,
              "automation_issue_required",
              "Choose an issue to run this automation on.",
            );
          const started = await insertAutomationRun(
            sql,
            actor.organizationId,
            automation,
            {
              dedupeKey: `manual:${key}`,
              trigger: "manual",
              issueId: input.issueId,
              actorId: actor.userId,
              depth: 0,
              variables: {},
            },
          );
          if (!started.id) throw runRejected(started.rejection);
          return { runIds: [started.id] };
        },
      );
    });
    this.wake();
    return result;
  }

  async receiveWebhook(
    receiverId: string,
    headers: Headers,
    body: string,
  ): Promise<{ runId: string | null }> {
    if (!z.uuid().safeParse(receiverId).success)
      throw new CloudError(404, "not_found", "Webhook is unavailable.");
    const result = await this.database.transaction(async (sql) => {
      const automation = (
        await sql.query<
          StoredAutomation & {
            organizationId: string;
            secret: Uint8Array;
          } & Record<string, unknown>
        >(
          `SELECT ${storedAutomationColumns},organization_id AS "organizationId",webhook_secret AS secret FROM cloud_automations
          WHERE webhook_receiver=$1 AND trigger_kind='webhook' FOR SHARE`,
          [receiverId],
        )
      ).rows[0];
      if (!automation)
        throw new CloudError(404, "not_found", "Webhook is unavailable.");
      const cipher = await requireCredentialStorage(sql, this.cipher);
      try {
        verifyWebhook(
          cipher
            .decrypt(
              Buffer.from(automation.secret),
              webhookSecretContext(automation.organizationId, automation.id),
            )
            .toString("utf8"),
          headers,
          body,
        );
      } catch (error) {
        if (error instanceof WebhookVerificationError)
          throw new CloudError(
            401,
            "invalid_signature",
            "The webhook signature is invalid.",
          );
        throw error;
      }
      let payload: unknown;
      try {
        payload = body ? JSON.parse(body) : {};
      } catch {
        throw new CloudError(
          400,
          "invalid_json",
          "Send the webhook payload as JSON.",
        );
      }
      const source = sourceOf(automation.trigger);
      const type =
        payload && typeof payload === "object" && "type" in payload
          ? payload.type
          : null;
      if (
        source &&
        (typeof type !== "string" || !source.eventTypes.includes(type))
      )
        return { runId: null };
      if (!automation.enabled)
        throw new CloudError(
          409,
          "automation_disabled",
          "This automation is paused.",
        );
      const owner = {
        organizationId: automation.organizationId,
        userId: automation.ownerId,
      };
      const reference =
        payload &&
        typeof payload === "object" &&
        "issue" in payload &&
        typeof payload.issue === "string"
          ? payload.issue.trim().toUpperCase()
          : null;
      let issueId: string | null = null;
      if (reference) {
        issueId =
          (
            await sql.query<{ id: string }>(
              "SELECT id FROM cloud_issues WHERE organization_id=$1 AND team_id=$2 AND identifier=$3",
              [owner.organizationId, automation.teamId, reference],
            )
          ).rows[0]?.id ?? null;
        if (!issueId)
          throw new CloudError(
            404,
            "issue_unavailable",
            `${reference.slice(0, 40)} is unavailable in this team.`,
          );
        if (!(await issueMatchesConditions(sql, owner, automation, issueId)))
          throw new CloudError(
            409,
            "automation_conditions",
            "The issue does not match the automation's conditions.",
          );
      }
      const started = await insertAutomationRun(
        sql,
        owner.organizationId,
        automation,
        {
          dedupeKey: `webhook:${headers.get("webhook-id")}`,
          trigger: "webhook",
          issueId,
          actorId: null,
          depth: 0,
          variables: { payload },
          payload: { payload },
        },
      );
      if (!started.id && started.rejection)
        throw runRejected(started.rejection);
      return { runId: started.id };
    });
    this.wake();
    return result;
  }
}
