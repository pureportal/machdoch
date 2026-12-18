import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeConfig } from "../runtime-contract.generated.js";
import { KitModelAdapter } from "@machdoch/model-runtime/kit-model-adapter";
import {
  createProviderAdapter,
  withProviderAdapterFactory,
} from "./provider-adapters.js";
import type { AgentModelAdapter } from "@machdoch/model-runtime/types";

it("keeps broker factories scoped across concurrent tasks and ahead of local credentials", async () => {
  const first: AgentModelAdapter = {
    startTurn: async () => ({ text: "first", toolCalls: [] }),
    continueTurn: async () => ({ text: "first", toolCalls: [] }),
  };
  const second: AgentModelAdapter = {
    startTurn: async () => ({ text: "second", toolCalls: [] }),
    continueTurn: async () => ({ text: "second", toolCalls: [] }),
  };
  const config = {
    provider: "openai",
    model: "scoped",
    offline: true,
  } as RuntimeConfig;
  const [a, b] = await Promise.all([
    withProviderAdapterFactory(
      () => first,
      async () => {
        await Promise.resolve();
        return createProviderAdapter(config, [], second);
      },
    ),
    withProviderAdapterFactory(
      () => second,
      async () => {
        await Promise.resolve();
        return createProviderAdapter(config, [], first);
      },
    ),
  ]);
  expect(a).toBe(first);
  expect(b).toBe(second);
  expect(await createProviderAdapter(config, [], first)).toBe(first);
});
describe("createProviderAdapter for Langdock", () => {
  const createConfig = (
    workspaceRoot: string,
    model: string,
  ): RuntimeConfig => ({
    workspaceRoot,
    mode: "machdoch",
    provider: "langdock",
    model,
    reasoning: "default",
    contextWindow: "default",
    offline: false,
    compatibility: {},
    providerAvailability: [],
    webSearch: {
      activeProvider: "none",
      providerAvailability: [],
    },
    reviewModel: {
      mode: "base",
    },
    internalTaskModel: {
      provider: "langdock",
      model,
      reasoning: "default",
    },
  });

  let workspaceRoot: string;

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "machdoch-langdock-"));
    vi.stubEnv("LANGDOCK_API_KEY", "sk-real-langdock-test");
    vi.stubEnv("MACHDOCH_LANGDOCK_BASE_URL", "https://api.langdock.com");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(workspaceRoot, { force: true, recursive: true });
  });

  it("runs every Langdock model family through the kit adapter", async () => {
    for (const model of [
      "gpt-5.5",
      "claude-sonnet-4-6-default",
      "gemini-2.5-flash",
    ])
      await expect(
        createProviderAdapter(
          createConfig(workspaceRoot, model),
          [],
          undefined,
        ),
      ).resolves.toBeInstanceOf(KitModelAdapter);
  });

  it("accepts model-independent context presets for fixed-size API providers", async () => {
    await expect(
      createProviderAdapter(
        {
          ...createConfig(workspaceRoot, "gpt-5.5"),
          contextWindow: "highest",
        },
        [],
        undefined,
      ),
    ).resolves.toBeInstanceOf(KitModelAdapter);
  });
});
