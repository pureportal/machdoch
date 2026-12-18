import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cliPathVariable } from "@pureportal/ai";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type {
  CloudCliLogin,
  CloudCliProvider,
} from "@machdoch/fleet-protocol/cloud-providers";
import type { CloudActor, CloudRole } from "../../../lib/cloud-contract";
import { SettingsCipher } from "../../settings-crypto";
import { createCloudRuntime, type CloudRuntime } from "../runtime";
import { createTestCloudDatabase } from "../test-database";
import { writeFakeCli } from "./cli-fixture";
import { CloudCliLogins } from "./cli-login";
import { kitCliProviders } from "./cli-connection";

const fixtures: Record<CloudCliProvider, string> = {
  "claude-code-cli": `import { existsSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    import { createInterface } from "node:readline";
    const args = process.argv.slice(2);
    const marker = join(process.env.CLAUDE_CONFIG_DIR, ".credentials.json");
    if (args[0] === "--version") {
      console.log("2.0.0 (Claude Code)");
      process.exit(0);
    }
    if (args[1] === "status") {
      const signedIn = existsSync(marker);
      console.log(JSON.stringify({ loggedIn: signedIn, email: signedIn ? "dev@example.test" : null }));
      process.exit(signedIn ? 0 : 1);
    }
    console.log("Opening browser to sign in…");
    console.log("If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true&state=abc");
    process.stdout.write("Paste code here if prompted > ");
    createInterface({ input: process.stdin }).once("line", (code) => {
      if (code.trim() !== "good-code") {
        console.error("OAuth error: Invalid code");
        process.exit(1);
      }
      writeFileSync(marker, "{}");
      process.exit(0);
    });`,
  "codex-cli": `import { existsSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    const args = process.argv.slice(2);
    const auth = join(process.env.CODEX_HOME, "auth.json");
    if (args[0] === "--version") {
      console.log("codex-cli 0.1.0");
      process.exit(0);
    }
    if (args[1] === "status") {
      console.error(existsSync(auth) ? "Logged in using ChatGPT" : "Not logged in");
      process.exit(existsSync(auth) ? 0 : 1);
    }
    console.log("1. Open this link in your browser and sign in to your account\\n   https://auth.openai.com/codex/device\\n\\n2. Enter this one-time code (expires in 15 minutes)\\n   CU4S-9YSKA");
    setTimeout(() => {
      writeFileSync(auth, "{}");
      process.exit(0);
    }, 300);`,
  "copilot-cli": `import { writeFileSync } from "node:fs";
    import { join } from "node:path";
    if (process.argv[2] === "--version") {
      console.log("1.0.0");
      process.exit(0);
    }
    console.log("To authenticate, visit https://github.com/login/device and enter code 1EDB-F922");
    console.log("Waiting for authorization...");
    setTimeout(() => {
      writeFileSync(join(process.env.COPILOT_HOME, "config.json"), "// This file is managed automatically.\\n" + JSON.stringify({ lastLoggedInUser: { host: "https://github.com", login: "octocat" } }));
      process.exit(0);
    }, 300);`,
};

let database: Awaited<ReturnType<typeof createTestCloudDatabase>>;
let runtime: CloudRuntime;
let directory: string;
let logins: CloudCliLogins;
let owner: CloudActor;
let member: CloudActor;
const providers: Partial<Record<CloudCliProvider | "openai", string>> = {};

async function settled(id: string): Promise<CloudCliLogin> {
  const deadline = Date.now() + 60_000;
  let login = await logins.get(owner, id);
  while (login.state === "waiting" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    login = await logins.get(owner, id);
  }
  return login;
}

beforeAll(async () => {
  database = await createTestCloudDatabase();
  runtime = createCloudRuntime(database, "https://cloud.example.test", {
    credentialsCipher: new SettingsCipher(randomBytes(32)),
  });
  directory = await mkdtemp(join(tmpdir(), "cli-login-test-"));
  process.env.MACHDOCH_CLOUD_CLI_HOME = join(directory, "homes");
  for (const [provider, source] of Object.entries(fixtures) as [
    CloudCliProvider,
    string,
  ][])
    process.env[cliPathVariable(kitCliProviders[provider])] =
      await writeFakeCli(directory, provider, source);
}, 120_000);
afterAll(async () => {
  delete process.env.MACHDOCH_CLOUD_CLI_HOME;
  for (const provider of Object.values(kitCliProviders))
    delete process.env[cliPathVariable(provider)];
  await database?.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});
beforeEach(async () => {
  await database.engine.exec(
    "TRUNCATE organizations,users CASCADE; TRUNCATE cloud_credential_key_checks",
  );
  const organizationId = randomUUID();
  await database.engine.query(
    "INSERT INTO organizations (id,name,slug) VALUES ($1,'Organization',gen_random_uuid()::text)",
    [organizationId],
  );
  async function add(role: CloudRole) {
    const userId = randomUUID();
    await database.engine.query(
      "INSERT INTO users (id,email,display_name) VALUES ($1,$2,$3)",
      [userId, `${role}@example.test`, role],
    );
    await database.engine.query(
      "INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,$3)",
      [organizationId, userId, role],
    );
    return { organizationId, userId };
  }
  owner = await add("owner");
  member = await add("member");
  for (const provider of [
    "claude-code-cli",
    "codex-cli",
    "copilot-cli",
    "openai",
  ] as const)
    providers[provider] = (
      await runtime.aiProviders.create(owner, randomUUID(), {
        name: provider,
        provider,
        region: null,
        models: ["model-1"],
        maxOutputTokens: 4096,
        dailyTokenBudget: 200000,
        maxConcurrentRequests: 4,
        apiKey: provider === "openai" ? "sk-test" : "",
      })
    ).id;
  logins = new CloudCliLogins(runtime.aiProviders);
});
afterEach(() => logins.close());

describe("CLI sign-in", { timeout: 180_000 }, () => {
  it("relays a pasted Claude code and reports a failed attempt", async () => {
    const id = providers["claude-code-cli"]!;
    expect((await logins.get(owner, id)).state).toBe("signed-out");
    const started = await logins.start(owner, id);
    expect(started).toMatchObject({
      state: "waiting",
      url: "https://claude.com/cai/oauth/authorize?code=true&state=abc",
      code: null,
      acceptsCode: true,
    });
    await logins.submitCode(owner, id, "wrong-code");
    expect(await settled(id)).toMatchObject({
      state: "failed",
      message: "The code was not accepted. Start sign-in again.",
    });
    await expect(
      logins.submitCode(owner, id, "good-code"),
    ).rejects.toMatchObject({ status: 409 });
    await logins.start(owner, id);
    await logins.submitCode(owner, id, "good-code");
    expect(await settled(id)).toMatchObject({
      state: "signed-in",
      account: "dev@example.test",
    });
  });

  it("shows device codes for Codex and Copilot and detects the finished sign-in", async () => {
    for (const [provider, expected] of [
      [
        "codex-cli",
        {
          url: "https://auth.openai.com/codex/device",
          code: "CU4S-9YSKA",
          account: "ChatGPT",
        },
      ],
      [
        "copilot-cli",
        {
          url: "https://github.com/login/device",
          code: "1EDB-F922",
          account: "octocat",
        },
      ],
    ] as const) {
      const id = providers[provider]!;
      expect(await logins.start(owner, id)).toMatchObject({
        state: "waiting",
        url: expected.url,
        code: expected.code,
        acceptsCode: false,
      });
      expect(await settled(id)).toMatchObject({
        state: "signed-in",
        account: expected.account,
      });
    }
  });

  it("is limited to administrators and CLI providers", async () => {
    await expect(
      logins.start(member, providers["claude-code-cli"]!),
    ).rejects.toMatchObject({ status: 403 });
    await expect(logins.get(owner, providers.openai!)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("cancels a pending sign-in and reports a missing CLI", async () => {
    const id = providers["claude-code-cli"]!;
    await logins.start(owner, id);
    expect((await logins.cancel(owner, id)).state).toBe("signed-out");
    const variable = cliPathVariable("claude");
    const installed = process.env[variable];
    process.env[variable] = join(directory, "missing-cli");
    try {
      expect(await logins.start(owner, id)).toMatchObject({
        state: "failed",
        message: expect.stringContaining("was not found"),
      });
    } finally {
      process.env[variable] = installed;
    }
  });

  it("refuses CLI sign-in and new CLI providers when the server turns CLIs off", async () => {
    process.env.PUREPORTAL_AI_CLI = "disabled";
    try {
      expect(
        await logins.start(owner, providers["claude-code-cli"]!),
      ).toMatchObject({ state: "failed" });
      await expect(
        runtime.aiProviders.create(owner, randomUUID(), {
          name: "Another Claude",
          provider: "claude-code-cli",
          region: null,
          models: ["model-1"],
          maxOutputTokens: 4096,
          dailyTokenBudget: 200000,
          maxConcurrentRequests: 4,
          apiKey: "",
        }),
      ).rejects.toMatchObject({ status: 422, code: "cli_disabled" });
    } finally {
      delete process.env.PUREPORTAL_AI_CLI;
    }
  });
});
