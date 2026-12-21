import { readFile } from "node:fs/promises";
import { idempotencyMigrations } from "@pureportal/api/pg";
import { authMigrations } from "@pureportal/auth";
import { hostMigrations } from "@pureportal/host/pg";
import { oauthMigrations } from "@pureportal/oauth/pg";
import { serverMigrations } from "@pureportal/server/pg";
import { webhookMigrations } from "@pureportal/webhooks/pg";
import { Pool } from "pg";

const kitMigrations = new Map(
  [
    ...authMigrations,
    ...oauthMigrations,
    ...idempotencyMigrations,
    ...serverMigrations,
    ...webhookMigrations,
    ...hostMigrations,
  ].map((migration) => [migration.id, migration.sql]),
);

export const cloudMigrations = [
  "002-administration.sql",
  "003-cycle-lifecycle.sql",
  "004-comments.sql",
  "005-execution.sql",
  "006-providers.sql",
  "007-chat.sql",
  "008-mcp.sql",
  "009-execution-providers.sql",
  "010-task-inference.sql",
  "011-repository-transfers.sql",
  "012-artifacts.sql",
  "013-client-workspaces.sql",
  "014-runtime-inference-options.sql",
  "015-labels.sql",
  "016-magic-links.sql",
  "017-sso.sql",
  "018-session-management.sql",
  "019-invitation-confirmation.sql",
  "020-schedules.sql",
  "021-task-schedules.sql",
  "022-schedule-lifecycle.sql",
  "023-issue-relations.sql",
  "024-team-workflows.sql",
  "025-installation.sql",
  "026-cutover.sql",
  "027-client-agents.sql",
  "028-chat-issue.sql",
  "029-project-planning.sql",
  "030-planning-surfaces.sql",
  "031-agent.sql",
  "032-project-updates.sql",
  "033-favorites-subscriptions.sql",
  "034-initiatives-milestones.sql",
  "035-triage.sql",
  "036-two-factor.sql",
  "037-issue-filters.sql",
  "038-sidebar-preferences.sql",
  "039-view-favorites.sql",
  "040-copilot-cli-provider.sql",
  "041-provider-sign-in.sql",
  "042-ai-activity.sql",
  "043-client-activity.sql",
  "044-github.sql",
  "045-remembered-sessions.sql",
  "046-automations.sql",
  "047-releases.sql",
  "048-attachments.sql",
  "049-remove-copilot-sidebar-item.sql",
  "050-organization-branding.sql",
  "051-git-providers.sql",
  "052-roles.sql",
  "053-sidebar-sections.sql",
  "054-organization-theme-logos.sql",
  "055-pulse.sql",
  "056-pull-request-reviewers.sql",
  "057-team-resources.sql",
  "058-autopilot.sql",
  "059-branch-profiles.sql",
  "060-ai-assignment.sql",
  "061-pull-request-checks.sql",
  "062-client-sign-in.sql",
  "063-machdoch-brand-mark.sql",
  "064-delivery-problems.sql",
  "065-hosted-runners.sql",
  "066-pull-request-opened.sql",
  "067-pull-request-notifications.sql",
  "068-automated-changes.sql",
  "069-automatic-sandbox.sql",
  "070-settings-scopes.sql",
  "071-saved-view-scopes.sql",
  "072-release-pipelines.sql",
  "073-loops.sql",
  "074-loop-trigger-variables.sql",
  "075-issue-slas.sql",
  "076-project-statuses-updates.sql",
  "077-customer-requests.sql",
  "078-notification-preferences.sql",
  "079-git-connections.sql",
  "080-git-review-settings.sql",
  "081-git-review-guides.sql",
  "082-chat-context-kinds.sql",
  "083-agent-handoffs.sql",
  "084-agent-relays.sql",
  "085-agent-personalization.sql",
  "086-git-issue-sync.sql",
  "087-git-backlinks.sql",
  "088-github-apps.sql",
  "089-loop-revision-changes.sql",
  "090-loop-lessons.sql",
  "091-execution-profile-revisions.sql",
  "092-loop-trials.sql",
  ...kitMigrations.keys(),
  "093-identity.sql",
  "100-label-timestamps.sql",
  "101-drop-legacy-oauth.sql",
  "102-entity-timestamps.sql",
  "103-saved-view-timestamps.sql",
  "104-sidebar-item-ids.sql",
  "105-administration-timestamps.sql",
  "106-schedule-missed-values.sql",
  "107-issue-filter-field-names.sql",
  "108-product-video-milliseconds.sql",
  "109-cli-provider-sign-in.sql",
  "110-webhook-events.sql",
  "111-connected-app-notifications.sql",
  "112-integrations.sql",
];

export async function cloudMigrationSql(name: string): Promise<string> {
  return (
    kitMigrations.get(name) ??
    readFile(new URL(`./migrations/${name}`, import.meta.url), "utf8")
  );
}

export interface CloudSql {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    parameters?: unknown[],
  ): Promise<{ rows: T[] }>;
}
export interface CloudDatabase {
  readonly pool: Pool;
  transaction<T>(operation: (sql: CloudSql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export class PostgresCloudDatabase implements CloudDatabase {
  readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 12,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      application_name: "machdoch.cloud",
    });
    this.pool.on("error", (error) =>
      console.error("Cloud database connection failed:", error.message),
    );
  }

  async transaction<T>(operation: (sql: CloudSql) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let releaseError: Error | undefined;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query(
        "SET LOCAL idle_in_transaction_session_timeout = '15s'",
      );
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        releaseError =
          rollbackError instanceof Error
            ? rollbackError
            : new Error("Rollback failed.");
      }
      throw error;
    } finally {
      client.release(releaseError);
    }
  }

  async migrate(): Promise<void> {
    const schema = await readFile(
      new URL("./schema.sql", import.meta.url),
      "utf8",
    );
    await this.transaction(async (sql) => {
      await sql.query("SELECT pg_advisory_xact_lock(1940327611)");
      await sql.query(
        "CREATE TABLE IF NOT EXISTS cloud_schema (version integer PRIMARY KEY CHECK (version = 1))",
      );
      const applied = await sql.query("SELECT version FROM cloud_schema");
      if (!applied.rows.length) {
        await sql.query(schema);
        await sql.query("INSERT INTO cloud_schema VALUES (1)");
      }
      await sql.query(
        "CREATE TABLE IF NOT EXISTS cloud_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
      );
      for (const name of cloudMigrations) {
        if (
          (
            await sql.query("SELECT name FROM cloud_migrations WHERE name=$1", [
              name,
            ])
          ).rows.length
        )
          continue;
        await sql.query(await cloudMigrationSql(name));
        await sql.query("INSERT INTO cloud_migrations (name) VALUES ($1)", [
          name,
        ]);
      }
    });
  }

  close(): Promise<void> {
    return this.pool.end();
  }
}
