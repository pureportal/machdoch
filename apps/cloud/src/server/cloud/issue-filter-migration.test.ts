import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "../routers/test-api";
import { cloudMigrationSql } from "./database";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

it("renames camelCase issue filter fields in stored filters", async () => {
  const { database, actor, send, teamId, runtime } = context;
  const viewId = randomUUID();
  const automation = await (
    await send("automations", {
      method: "POST",
      body: {
        name: "Parents",
        teamId,
        trigger: { kind: "manual" },
        actions: [{ kind: "comment", body: "Checked" }],
      },
    })
  ).json();
  await database.transaction(async (sql) => {
    await sql.query(
      "INSERT INTO cloud_saved_views (organization_id,id,user_id,name,filters) VALUES ($1,$2,$3,'View',$4)",
      [
        actor.organizationId,
        viewId,
        actor.userId,
        JSON.stringify({
          filter:
            "hasParent:yes;!pullRequest:none;(releasedIn:none|hasSubIssues:yes)",
          "hasSubIssues.not": "yes",
          hide: "pullRequest",
          query: "releasedIn",
        }),
      ],
    );
    await sql.query(
      "UPDATE cloud_automations SET conditions=$3 WHERE organization_id=$1 AND id=$2",
      [
        actor.organizationId,
        automation.id,
        JSON.stringify([
          { field: "hasParent", negated: false, values: ["yes"] },
        ]),
      ],
    );
  });

  await database.engine.exec(
    await cloudMigrationSql("107-issue-filter-field-names.sql"),
  );

  const view = await database.transaction((sql) =>
    sql.query<{ filters: Record<string, string> }>(
      "SELECT filters FROM cloud_saved_views WHERE organization_id=$1 AND id=$2",
      [actor.organizationId, viewId],
    ),
  );
  expect(view.rows[0]!.filters).toEqual({
    filter:
      "has_parent:yes;!pull_request:none;(released_in:none|has_sub_issues:yes)",
    "has_sub_issues.not": "yes",
    hide: "pullRequest",
    query: "releasedIn",
  });
  expect(
    (await runtime.automations.service.get(actor, automation.id)).conditions,
  ).toEqual([{ field: "has_parent", negated: false, values: ["yes"] }]);
});
