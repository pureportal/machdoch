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

it("reads your access and changes the organization", async () => {
  const { send, actor } = context;
  const access = await (await send("me")).json();
  expect(access).toMatchObject({
    userId: actor.userId,
    organizationId: actor.organizationId,
    role: "owner",
    owner: true,
  });
  expect(access.permissions).toContain("members_manage");

  const path = `organizations/${actor.organizationId}`;
  const read = await send(path);
  const etag = read.headers.get("etag")!;
  const current = await read.json();
  const renamed = await send(path, {
    method: "PATCH",
    body: { title: "Renamed" },
    headers: { "if-match": etag },
  });
  expect(await renamed.json()).toMatchObject({
    title: "Renamed",
    brand: current.brand,
    revision: current.revision + 1,
  });
  const stale = await send(path, {
    method: "PATCH",
    body: { title: "Stale" },
    headers: { "if-match": etag },
  });
  expect(stale.status).toBe(412);
  const imageWithoutLogo = await send(path, {
    method: "PATCH",
    body: { brand: { ...current.brand, mark: "image" } },
  });
  expect(imageWithoutLogo.status).toBe(422);
  expect((await send(`organizations/${randomUUID()}`)).status).toBe(404);
});

it("changes member access and manages roles", async () => {
  const { send, actor, database } = context;
  const userId = randomUUID();
  await database.engine.query(
    "INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Robin')",
    [userId, `${userId}@example.test`],
  );
  await database.engine.query(
    "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'member')",
    [actor.organizationId, userId],
  );
  const members = (await (await send("members")).json()).items;
  expect(members.map((entry: { id: string }) => entry.id)).toContain(userId);

  const changed = await send(`members/${userId}`, {
    method: "PATCH",
    body: { role: "viewer" },
  });
  expect(await changed.json()).toMatchObject({
    id: userId,
    title: "Robin",
    role: "viewer",
    active: true,
    revision: 2,
  });

  const created = await send("roles", {
    method: "POST",
    body: {
      title: "Triager",
      scope: "organization",
      permissions: ["issues_edit"],
    },
  });
  expect(created.status).toBe(201);
  const role = await created.json();
  expect(role).toMatchObject({
    title: "Triager",
    permissions: ["issues_edit"],
    builtin: false,
    memberCount: 0,
  });

  const updated = await send(`roles/${role.id}`, {
    method: "PATCH",
    body: { description: "Sorts incoming issues." },
  });
  const updatedRole = await updated.json();
  expect(updatedRole).toMatchObject({
    description: "Sorts incoming issues.",
    permissions: ["issues_edit"],
    revision: role.revision + 1,
  });

  expect(
    (
      await send(`roles/${role.id}`, {
        method: "DELETE",
        headers: { "if-match": `"r${role.revision}"` },
      })
    ).status,
  ).toBe(412);
  expect((await send(`roles/${role.id}`, { method: "DELETE" })).status).toBe(
    204,
  );
  const roles = (await (await send("roles")).json()).items;
  expect(roles.map((entry: { id: string }) => entry.id)).not.toContain(role.id);
});
