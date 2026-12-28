import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { ACR_MFA, ACR_SINGLE } from "@pureportal/auth";
import { freeSnapshot } from "@pureportal/billing";
import { billingApp } from "@pureportal/billing-catalog";
import type { Pool } from "pg";
import {
  cloudMigrationSql,
  cloudMigrations,
  type CloudDatabase,
  type CloudSql,
} from "./database";
import type { CloudActor, CloudIssue } from "../../lib/cloud-contract";
import { planSlug } from "../../lib/cloud-plan-contract";
import { cloudSessionCookie } from "./identity";
import { writePlan } from "./plans/plan";

export async function testStatusReference(
  database: CloudDatabase,
  actor: CloudActor,
  teamId: string,
  category: CloudIssue["state"],
) {
  return database.transaction(async (sql) => {
    const status = (
      await sql.query<{ id: string; revision: number }>(
        "SELECT id,revision FROM cloud_workflow_statuses WHERE organization_id=$1 AND team_id=$2 AND category=$3 AND NOT archived ORDER BY position LIMIT 1",
        [actor.organizationId, teamId, category],
      )
    ).rows[0];
    if (!status) throw new Error(`Test workflow has no ${category} status`);
    return status;
  });
}

export function testPool(engine: PGlite): Pool {
  const query = async (text: string, values?: unknown[]) => {
    const result = await engine.query(text, values);
    return {
      rows: result.rows,
      rowCount: result.affectedRows || result.rows.length,
    };
  };
  return {
    query,
    connect: async () => ({ query, release: () => undefined }),
  } as unknown as Pool;
}

export async function createTestCloudDatabase(): Promise<
  CloudDatabase & { engine: PGlite }
> {
  const engine = new PGlite();
  await engine.exec(
    await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
  );
  for (const name of cloudMigrations)
    await engine.exec(await cloudMigrationSql(name));
  const database = {
    engine,
    pool: testPool(engine),
    transaction: <T>(operation: (sql: CloudSql) => Promise<T>) =>
      engine.transaction(operation),
    close: () => engine.close(),
  };
  await setTestPlan(database, "pro");
  return database;
}

export async function setTestPlan(
  database: CloudDatabase,
  plan: "free" | "plus" | "pro",
): Promise<void> {
  const paid = plan === "free" ? null : billingApp(planSlug).plans[plan];
  await database.transaction((sql) =>
    writePlan(sql, {
      ...freeSnapshot(planSlug),
      ...(paid && {
        plan,
        entitlements: paid.entitlements,
        limits: paid.limits,
        validUntil: new Date(Date.now() + 14 * 86_400_000),
      }),
    }),
  );
}

export async function createTestSession(
  database: CloudDatabase,
  userId: string,
  options: { mfa: boolean } = { mfa: true },
): Promise<{ token: string; cookie: string; sessionHash: string }> {
  const token = randomBytes(32).toString("base64url");
  const sessionHash = createHash("sha256").update(token).digest("base64url");
  await database.transaction((sql) =>
    sql.query(
      `INSERT INTO auth_sessions (id_hash,user_id,idle_expires_at,expires_at,auth_time,amr,acr)
       VALUES ($1,$2,now()+interval '7 days',now()+interval '30 days',now(),$3,$4)`,
      [
        sessionHash,
        userId,
        options.mfa ? ["pwd", "otp", "mfa"] : ["pwd"],
        options.mfa ? ACR_MFA : ACR_SINGLE,
      ],
    ),
  );
  return { token, cookie: `${cloudSessionCookie}=${token}`, sessionHash };
}

export async function completeTestSetup(
  database: CloudDatabase,
): Promise<void> {
  await database.pool.query(
    "INSERT INTO auth_settings (registration,passkey,password,email_code,email_link,pureportal,operator) VALUES ('closed',true,true,true,true,false,'\"household\"') ON CONFLICT (id) DO NOTHING",
  );
}

export async function createTestOwner(
  database: CloudDatabase,
  email = "owner@example.test",
): Promise<CloudActor> {
  const actor = { userId: randomUUID(), organizationId: randomUUID() };
  await database.transaction(async (sql) => {
    await sql.query(
      "INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Owner')",
      [actor.userId, email],
    );
    await sql.query(
      "INSERT INTO organizations (id,name,slug) VALUES ($1,'Test',$2)",
      [actor.organizationId, actor.organizationId],
    );
    await sql.query(
      "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'owner')",
      [actor.organizationId, actor.userId],
    );
    await sql.query(
      "UPDATE cloud_installation SET organization_id=$1 WHERE id=1",
      [actor.organizationId],
    );
  });
  return actor;
}
