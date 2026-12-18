import {
  createDeliveryWorker,
  createWebhookPublisher,
  type DeliveryWorker,
  type Sender,
  type WebhookStore,
} from "@pureportal/webhooks";
import { createPgWebhookStore } from "@pureportal/webhooks/pg";
import type { Pool } from "pg";
import { cloudEvents } from "../../contract/events";
import { SLUG } from "../../contract/shared";
import { entityLinks } from "../pureportal/entities";
import type { CloudDatabase, CloudSql } from "./database";

export const webhookBatchSize = 50;
const pruneIntervalMs = 3_600_000;

interface QueuedEvent extends Record<string, unknown> {
  sequence: string;
  organizationId: string;
  type: string;
  subjectType: string;
  subjectId: string;
  title: string;
  data: Record<string, unknown>;
  teamId: string | null;
  permission: string | null;
  occurredAt: Date;
}

const audienceQuery = `SELECT m.user_id::text AS "userId"
  FROM organization_members m
  JOIN users u ON u.id=m.user_id AND u.status='active'
  JOIN cloud_roles r ON r.organization_id=m.organization_id AND r.key=m.role
  LEFT JOIN cloud_teams t ON t.organization_id=m.organization_id AND t.id=$2::uuid
  WHERE m.organization_id=$1 AND m.active
  AND ($2::uuid IS NULL OR cloud_team_visible(t.organization_id,t.id,t.visibility,m.user_id))
  AND ($3::text IS NULL OR m.role='owner' OR $3::text=ANY(r.permissions))`;

export class CloudWebhooks {
  readonly store: WebhookStore;
  private readonly worker: DeliveryWorker;
  private prunedAt = 0;

  constructor(
    private readonly database: CloudDatabase,
    private readonly origin: string,
    send?: Sender,
  ) {
    this.store = createPgWebhookStore(database.pool);
    this.worker = createDeliveryWorker({
      store: this.store,
      slug: SLUG,
      onDisabled: async () => {},
      ...(send ? { send } : {}),
    });
  }

  async tick(): Promise<number> {
    const published = await this.database.transaction((sql) =>
      this.publishQueued(sql),
    );
    const { delivered, failed } = await this.worker.runOnce();
    if (Date.now() - this.prunedAt >= pruneIntervalMs) {
      this.prunedAt = Date.now();
      await this.worker.prune();
    }
    return published + delivered + failed;
  }

  private async publishQueued(sql: CloudSql): Promise<number> {
    const events = (
      await sql.query<QueuedEvent>(
        `SELECT sequence::text,organization_id AS "organizationId",type,subject_type AS "subjectType",subject_id AS "subjectId",title,data,
          team_id AS "teamId",permission,occurred_at AS "occurredAt"
        FROM cloud_webhook_events ORDER BY sequence LIMIT ${webhookBatchSize} FOR UPDATE SKIP LOCKED`,
      )
    ).rows;
    const store = createPgWebhookStore(sql as unknown as Pick<Pool, "query">);
    for (const event of events) {
      const userIds = (
        await sql.query<{ userId: string }>(audienceQuery, [
          event.organizationId,
          event.teamId,
          event.permission,
        ])
      ).rows.map((row) => row.userId);
      if (userIds.length)
        await createWebhookPublisher({
          store,
          events: cloudEvents,
          now: () => event.occurredAt,
        })({
          type: event.type,
          subject: {
            ...entityLinks(this.origin, event.subjectType, event.subjectId),
            title: event.title,
          },
          data: event.data,
          tenant: event.organizationId,
          audience: { tenantId: event.organizationId, userIds },
        });
      await sql.query("DELETE FROM cloud_webhook_events WHERE sequence=$1", [
        event.sequence,
      ]);
    }
    return events.length;
  }
}
