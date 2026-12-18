import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { SettingsCipher } from "../settings-crypto";
import { createApiTestContext, type ApiTestContext } from "./test-api";

const apiUrl = "https://api.github.test";
const token = `github_pat_${"b".repeat(60)}`;
const pull = {
  number: 1,
  title: "Fix sign-in",
  body: "Moves the button.",
  html_url: "https://github.test/acme/app/pull/1",
  state: "open",
  draft: false,
  merged_at: null,
  user: { login: "octocat" },
  head: { ref: "fix-sign-in", sha: "a".repeat(40) },
  base: { ref: "main" },
  mergeable: true,
  mergeable_state: "clean",
  updated_at: new Date().toISOString(),
};

const transport = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const { pathname } = new URL(String(input));
  const method = init?.method ?? "GET";
  const json = (value: unknown, status = 200) =>
    Response.json(value, { status });
  if (pathname === "/user") return json({ login: "octocat" });
  if (pathname === "/repos/acme/app")
    return json({
      id: 7,
      full_name: "acme/app",
      private: true,
      default_branch: "main",
      html_url: "https://github.test/acme/app",
    });
  if (pathname === "/repos/acme/app/hooks" && method === "POST")
    return json({ id: 99 }, 201);
  if (pathname === "/repos/acme/app/hooks/99")
    return new Response(null, { status: 204 });
  if (pathname === "/repos/acme/app/pulls") return json([pull]);
  if (pathname === "/repos/acme/app/pulls/1")
    return json({ ...pull, additions: 3, deletions: 1 });
  if (pathname === "/repos/acme/app/pulls/1/files")
    return json([
      {
        filename: "src/sign-in.ts",
        status: "modified",
        additions: 2,
        deletions: 1,
        patch: "@@ -1 +1,2 @@\n-old\n+new\n+more",
      },
      {
        filename: "src/button.ts",
        status: "added",
        additions: 1,
        deletions: 0,
        patch: "@@ -0,0 +1 @@\n+export {};",
      },
    ]);
  if (pathname.endsWith("/check-runs"))
    return json({ total_count: 0, check_runs: [] });
  if (pathname.endsWith("/status")) return json({ statuses: [] });
  if (method === "GET" && pathname.startsWith("/repos/acme/app/"))
    return json([]);
  return json({ message: "Not Found" }, 404);
}) as typeof fetch;

let context: ApiTestContext;

beforeAll(async () => {
  context = await createApiTestContext({
    credentialsCipher: new SettingsCipher(randomBytes(32)),
    gitFetch: transport,
  });
}, 120_000);

afterAll(async () => {
  await context?.database.close();
});

async function json(response: Promise<Response>) {
  return (await response).json();
}

it("connects GitHub, follows a repository and serves its pull requests", async () => {
  const { send, runtime, teamId } = context;
  const created = await send("git-connections", {
    method: "POST",
    body: {
      provider: "github",
      apiUrl,
      token,
      automate: true,
      codeAccess: true,
      oauthClientId: null,
    },
  });
  expect(created.status).toBe(201);
  const connection = await created.json();
  expect(created.headers.get("location")).toBe(
    `/api/v1/git-connections/${connection.id}`,
  );
  expect(connection).toMatchObject({ account: "octocat", repositories: [] });
  expect(JSON.stringify(connection)).not.toContain(token);

  const added = await send(`git-connections/${connection.id}/repositories`, {
    method: "POST",
    body: { fullName: "acme/app" },
  });
  expect(added.status).toBe(201);
  const repository = await added.json();
  expect(repository).toMatchObject({
    provider: "github",
    fullName: "acme/app",
  });
  expect(await json(send("git-repositories"))).toEqual({
    items: [repository],
    nextCursor: null,
  });

  expect(
    (
      await send(`git-connections/${connection.id}`, {
        method: "PATCH",
        body: { codeAccess: false },
        headers: { "if-match": `"r${connection.revision + 1}"` },
      })
    ).status,
  ).toBe(412);
  expect(
    await json(
      send(`git-connections/${connection.id}`, {
        method: "PATCH",
        body: { codeAccess: false },
        headers: { "if-match": `"r${connection.revision}"` },
      }),
    ),
  ).toMatchObject({ codeAccess: false, automate: true, apiUrl });

  expect(
    await json(
      send(`git-repositories/${repository.id}/settings`, {
        method: "PUT",
        body: { teamId, issueSync: false },
      }),
    ),
  ).toEqual({ teamId, issueSync: false });

  expect(
    await json(
      send(`git-connections/${connection.id}/sync`, {
        method: "POST",
        body: {},
      }),
    ),
  ).toEqual({});
  for (let round = 0; round < 50; round++)
    if (!(await runtime.git.sync.tick())) break;

  const listed = await json(send("pull-requests?stage=review"));
  expect(listed.items).toMatchObject([
    {
      pullRequest: { number: 1, title: "Fix sign-in", state: "open" },
      issues: [],
    },
  ]);
  const pullRequestId = listed.items[0].pullRequest.id;
  expect(await json(send(`pull-requests/${pullRequestId}`))).toMatchObject({
    pullRequest: { id: pullRequestId, additions: 3 },
    body: "Moves the button.",
    actingAs: null,
  });
  const files = await json(
    send(`pull-requests/${pullRequestId}/files?limit=1`),
  );
  expect(files.items).toMatchObject([{ filename: "src/sign-in.ts" }]);
  expect(files.nextCursor).toEqual(expect.any(String));
  expect(
    await json(send(`pull-requests/${pullRequestId}/review-guide`)),
  ).toEqual({ enabled: false, guide: null });
  expect(
    (await send("pull-requests/00000000-0000-4000-8000-000000000000")).status,
  ).toBe(404);

  expect(
    await json(
      send(`teams/${teamId}/git-status-rules`, {
        method: "PATCH",
        body: { merged: null },
      }),
    ),
  ).toMatchObject({ team: { id: teamId }, rules: { merged: null } });

  expect(
    (await send(`git-repositories/${repository.id}`, { method: "DELETE" }))
      .status,
  ).toBe(204);
  expect(
    (await send(`git-connections/${connection.id}`, { method: "DELETE" }))
      .status,
  ).toBe(204);
  expect(await json(send("git-settings"))).toMatchObject({
    connections: [],
    credentialStorageAvailable: true,
  });
});

it("changes review settings and reads personal Git views", async () => {
  const { send, teamId } = context;
  const settings = await send("git-review-settings");
  const current = await settings.json();
  const etag = settings.headers.get("etag")!;
  const toggles = { ...current, revision: undefined, reviewGuides: true };
  expect(
    await json(
      send("git-review-settings", {
        method: "PUT",
        body: toggles,
        headers: { "if-match": etag },
      }),
    ),
  ).toMatchObject({ reviewGuides: true, revision: current.revision + 1 });
  expect(
    (
      await send("git-review-settings", {
        method: "PUT",
        body: toggles,
        headers: { "if-match": etag },
      })
    ).status,
  ).toBe(412);

  expect(await json(send("git-accounts"))).toEqual({
    accounts: {},
    connections: {},
    credentialStorageAvailable: true,
  });
  expect(await json(send("pull-request-reviews"))).toEqual({
    accounts: [],
    pullRequests: [],
  });
  const issue = await json(
    send("issues", { method: "POST", body: { teamId, title: "Ship it" } }),
  );
  expect(await json(send(`issues/${issue.id}/git-activity`))).toEqual({
    pullRequests: [],
    commits: [],
  });
  expect(await json(send(`issues/${issue.id}/delivery`))).toMatchObject({
    pullRequests: [],
    entries: [],
  });
});
