import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApiTestContext, type ApiTestContext } from "./test-api";

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext();
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

async function notify(issueId: string, detail: string): Promise<string> {
  const id = randomUUID();
  await context.database.engine.query(
    `INSERT INTO cloud_notifications (organization_id,id,user_id,team_id,kind,issue_id,detail,inbox)
     VALUES ($1,$2,$3,$4,'mentioned',$5,$6,true)`,
    [
      context.actor.organizationId,
      id,
      context.actor.userId,
      context.teamId,
      issueId,
      detail,
    ],
  );
  return id;
}

it("lists, marks and dismisses notifications", async () => {
  const { send, teamId } = context;
  const issue = await (
    await send("issues", { method: "POST", body: { teamId, title: "Ping" } })
  ).json();
  const first = await notify(issue.id, "First mention");
  const second = await notify(issue.id, "Second mention");
  expect(await (await send("notifications/unread-count")).json()).toEqual({
    unread: 2,
  });

  const read = await send("notifications/mark-read", {
    method: "POST",
    body: { ids: [first] },
  });
  expect(await read.json()).toEqual({ unread: 1 });
  expect(
    (await (await send("notifications?state=unread")).json()).items.map(
      (entry: { id: string }) => entry.id,
    ),
  ).toEqual([second]);

  const allRead = await send("notifications/mark-all-read", {
    method: "POST",
    body: {},
  });
  expect(await allRead.json()).toEqual({ unread: 0 });

  const dismissed = await send("notifications/dismiss", {
    method: "POST",
    body: { ids: [first] },
  });
  expect(await dismissed.json()).toEqual({ unread: 0 });
  const listed = await (await send("notifications")).json();
  expect(listed.items).toMatchObject([
    {
      id: second,
      kind: "mentioned",
      detail: "Second mention",
      read: true,
      issueId: issue.id,
      issueIdentifier: issue.identifier,
    },
  ]);
});
