import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { cloudMigrationSql, cloudMigrations } from "../database";

it("upgrades existing issue schedules without rewriting published snapshots or occurrence receipts", async () => {
  const database = new PGlite();
  try {
    await database.exec(
      await readFile(new URL("../schema.sql", import.meta.url), "utf8"),
    );
    for (const migration of cloudMigrations) {
      if (migration === "021-task-schedules.sql") break;
      await database.exec(await cloudMigrationSql(migration));
    }
    const org = randomUUID(),
      user = randomUUID(),
      team = randomUUID(),
      schedule = randomUUID();
    await database.query(
      "INSERT INTO cloud_organizations (id,name) VALUES ($1,'Migration')",
      [org],
    );
    await database.query(
      "INSERT INTO cloud_users (id,email,name,password_hash) VALUES ($1,'migration@example.test','Owner','test')",
      [user],
    );
    await database.query(
      "INSERT INTO cloud_memberships(organization_id,user_id,role) VALUES($1,$2,'owner')",
      [org, user],
    );
    await database.query(
      "INSERT INTO cloud_teams(organization_id,id,name,key,visibility,estimate_scale) VALUES($1,$2,'Team','MI','organization','[]')",
      [org, team],
    );
    const issue = { teamId: team, title: "Keep the recurring issue" };
    await database.query(
      "INSERT INTO cloud_issue_schedules(organization_id,id,team_id,owner_id,owner_epoch,user_epoch,team_epoch,name,enabled,issue,recurrence,definition_key,missed,catch_up_limit,lookback_hours,next_at) VALUES($1,$2,$3,$4,1,1,1,'Existing',true,$5,'{}',$6,'latest',1,24,2000)",
      [org, schedule, team, user, JSON.stringify(issue), "a".repeat(64)],
    );
    const snapshot = {
      id: schedule,
      teamId: team,
      issue,
      enabled: true,
      revision: 1,
    };
    await database.query(
      "INSERT INTO cloud_schedule_revisions(organization_id,schedule_id,revision,actor_id,snapshot) VALUES($1,$2,1,$3,$4)",
      [org, schedule, user, JSON.stringify(snapshot)],
    );
    await database.query(
      "INSERT INTO cloud_schedule_occurrences(organization_id,schedule_id,revision,nominal_at,accounted_through,outcome) VALUES($1,$2,1,1000,1500,'skipped')",
      [org, schedule],
    );
    await database.exec(
      await readFile(
        new URL("../migrations/021-task-schedules.sql", import.meta.url),
        "utf8",
      ),
    );
    expect(
      (
        await database.query(
          "SELECT action,enabled,admitted_runs,allocated_tokens FROM cloud_schedules WHERE id=$1",
          [schedule],
        )
      ).rows[0],
    ).toMatchObject({
      action: { kind: "create-issue", issue },
      enabled: true,
      admitted_runs: 0,
      allocated_tokens: 0,
    });
    expect(
      (
        await database.query(
          "SELECT snapshot FROM cloud_schedule_revisions WHERE schedule_id=$1",
          [schedule],
        )
      ).rows[0],
    ).toEqual({ snapshot });
    expect(
      (
        await database.query(
          "SELECT nominal_at,accounted_through,outcome,run_id FROM cloud_schedule_occurrences WHERE schedule_id=$1",
          [schedule],
        )
      ).rows[0],
    ).toMatchObject({
      nominal_at: 1000,
      accounted_through: 1500,
      outcome: "skipped",
      run_id: null,
    });
  } finally {
    await database.close();
  }
}, 120_000);
