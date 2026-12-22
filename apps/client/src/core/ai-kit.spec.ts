import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type RecordedExchange,
  startRecordedProvider,
  stopRecordedProviders,
} from "./__test__/recorded-provider.js";
import { runAiKitCommand } from "./ai-kit.js";

interface Fixture {
  input: Record<string, unknown>;
  connection?: Record<string, string>;
  base: string;
  exchanges: RecordedExchange[];
  audio?: string[];
  output: unknown;
}

const FIXTURES = join(import.meta.dirname, "__test__", "fixtures", "ai-kit");
const API_KEY = "test-key";

afterEach(stopRecordedProviders);

async function lines(input: unknown): Promise<string[]> {
  const written: string[] = [];
  await runAiKitCommand(Readable.from([JSON.stringify(input)]), (line) =>
    written.push(line),
  );
  return written;
}

async function command(input: unknown): Promise<string> {
  const written = await lines(input);
  expect(written).toHaveLength(1);
  return written.join("");
}

describe("ai-kit command", () => {
  const fixtures = readdirSync(FIXTURES).filter((name) =>
    name.endsWith(".json"),
  );

  it.each(fixtures)("replays %s through the kit", async (name) => {
    vi.stubEnv("PUREPORTAL_AI_PRIVATE_NETWORK", "enabled");
    const fixture = JSON.parse(
      readFileSync(join(FIXTURES, name), "utf8"),
    ) as Fixture;
    const provider = await startRecordedProvider(fixture.exchanges);

    const written = await lines({
      ...fixture.input,
      connection: {
        apiKey: API_KEY,
        baseUrl: `${provider.url}${fixture.base}`,
        ...fixture.connection,
      },
    });
    const output = (written.at(-1) ?? "").replaceAll(
      provider.url.replace("http", "ws"),
      "{{socket}}",
    );

    expect(written.slice(0, -1).map((line) => JSON.parse(line))).toEqual(
      (fixture.audio ?? []).map((data) => ({ event: "audio", data })),
    );
    expect(JSON.parse(output)).toEqual(fixture.output);
    expect(written.join("\n")).not.toContain(API_KEY);
    expect(provider.requests).toMatchObject(
      fixture.exchanges.map(({ method, path, headers }) => ({
        method,
        path: `${fixture.base}${path}`,
        headers: headers ?? {},
      })),
    );
    expect(provider.requests.map(({ body, form }) => ({ body, form }))).toEqual(
      fixture.exchanges.map(({ body, form }) => ({ body, form })),
    );
  });

  it.each([
    [
      "an unknown call",
      { call: "translate", provider: "openai", connection: {} },
    ],
    [
      "a media call without a request",
      { call: "image", provider: "openai", connection: {} },
    ],
    [
      "a subscription provider",
      {
        call: "run",
        provider: "codex",
        connection: {},
        request: { prompt: "Hi" },
      },
    ],
    [
      "workspace access",
      {
        call: "run",
        provider: "openai",
        connection: { apiKey: API_KEY },
        request: { prompt: "Hi", workspace: { root: "C:\\" } },
      },
    ],
    [
      "an unknown connection setting",
      {
        call: "verify",
        provider: "openai",
        connection: { apiKey: API_KEY, organization: "org" },
      },
    ],
  ])("rejects %s before contacting a provider", async (_, input) => {
    expect(JSON.parse(await command(input))).toEqual({
      ok: false,
      error: {
        code: "invalid_request",
        message: expect.any(String),
        uncertain: false,
        status: null,
        requestId: null,
      },
    });
  });

  it("rejects private endpoints unless the kit policy allows them", async () => {
    const provider = await startRecordedProvider([]);

    const output = JSON.parse(
      await command({
        call: "verify",
        provider: "openai",
        connection: { apiKey: API_KEY, baseUrl: `${provider.url}/v1` },
      }),
    );

    expect(output).toMatchObject({
      ok: false,
      error: { code: "blocked_endpoint" },
    });
    expect(provider.requests).toHaveLength(0);
  });
});
