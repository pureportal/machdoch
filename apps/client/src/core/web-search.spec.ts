/// <reference types="vitest/globals" />

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AiSearchRequest } from "@pureportal/ai";
import {
  startRecordedProvider,
  stopRecordedProviders,
} from "./__test__/recorded-provider.ts";
import { executeWebSearch } from "./web-search.ts";

const kitTarget = vi.hoisted(() => ({ origin: "" }));

vi.mock("@pureportal/ai", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@pureportal/ai")>();
  return {
    ...kit,
    searchWeb: (request: AiSearchRequest) =>
      kit.searchWeb({
        ...request,
        connection: {
          ...request.connection,
          baseUrl: kitTarget.origin,
          allowPrivateNetwork: true,
        },
      }),
  };
});

const workspacesToClean: string[] = [];
const originalEnvironment = new Map<string, string | undefined>();
const ISOLATED_ENV_KEYS = [
  "PERPLEXITY_API_KEY",
  "SERPER_API_KEY",
  "TAVILY_API_KEY",
  "MACHDOCH_USER_CONFIG_DIR",
] as const;

const createWorkspace = async (): Promise<string> => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "machdoch-search-"));
  workspacesToClean.push(workspaceRoot);
  process.env.MACHDOCH_USER_CONFIG_DIR = join(workspaceRoot, ".user-config");
  return workspaceRoot;
};

const isolateEnvironment = (): void => {
  for (const key of ISOLATED_ENV_KEYS) {
    if (!originalEnvironment.has(key)) {
      originalEnvironment.set(key, process.env[key]);
    }

    delete process.env[key];
  }
};

const restoreEnvironment = (): void => {
  for (const [key, value] of originalEnvironment) {
    if (value === undefined) {
      delete process.env[key];
      continue;
    }

    process.env[key] = value;
  }

  originalEnvironment.clear();
};

afterEach(async () => {
  vi.unstubAllGlobals();
  restoreEnvironment();
  await stopRecordedProviders();

  await Promise.all(
    workspacesToClean
      .splice(0)
      .map((workspaceRoot) =>
        rm(workspaceRoot, { recursive: true, force: true }),
      ),
  );
});

describe("executeWebSearch", () => {
  it("searches Perplexity through the AI kit with bounded result content", async () => {
    isolateEnvironment();
    await createWorkspace();
    process.env.PERPLEXITY_API_KEY = "perplexity-test-key-1234567890";
    const provider = await startRecordedProvider([
      {
        method: "POST",
        path: "/search",
        json: {
          id: "search-1",
          results: [
            {
              title: " Perplexity Search API ",
              url: "https://docs.perplexity.ai/api-reference/search-post",
              snippet: "Ranked web results with extracted page content.",
              date: "2026-05-01",
            },
            {
              title: "Changelog",
              url: "https://docs.perplexity.ai/changelog",
              snippet: "",
              last_updated: "2026-04-02",
            },
            { title: "", url: "https://example.com/untitled" },
          ],
        },
      },
    ]);
    kitTarget.origin = provider.url;

    const result = await executeWebSearch(
      "perplexity",
      "  Perplexity search API  ",
      4,
    );

    expect(provider.requests).toMatchObject([
      {
        method: "POST",
        path: "/search",
        headers: { authorization: "Bearer perplexity-test-key-1234567890" },
        body: {
          query: "Perplexity search API",
          max_results: 4,
          max_tokens: 8000,
          max_tokens_per_page: 1024,
        },
      },
    ]);
    expect(result).toEqual({
      provider: "perplexity",
      query: "Perplexity search API",
      results: [
        {
          title: "Perplexity Search API",
          url: "https://docs.perplexity.ai/api-reference/search-post",
          snippet: "Ranked web results with extracted page content.",
          date: "2026-05-01",
        },
        {
          title: "Changelog",
          url: "https://docs.perplexity.ai/changelog",
          snippet: "No snippet was returned.",
          date: "2026-04-02",
        },
      ],
    });
  });

  it("reports a rejected Perplexity key without exposing it", async () => {
    isolateEnvironment();
    await createWorkspace();
    process.env.PERPLEXITY_API_KEY = "perplexity-test-key-1234567890";
    const provider = await startRecordedProvider([
      {
        method: "POST",
        path: "/search",
        status: 401,
        json: {
          error: { message: "Invalid key perplexity-test-key-1234567890" },
        },
      },
    ]);
    kitTarget.origin = provider.url;

    const search = executeWebSearch("perplexity", "current docs");

    await expect(search).rejects.toThrow(
      /^Perplexity web search request failed: /u,
    );
    await expect(search).rejects.not.toThrow("perplexity-test-key-1234567890");
    expect(provider.requests).toHaveLength(1);
  });

  it("runs Tavily searches with automatic query parameters and explicit response limits", async () => {
    isolateEnvironment();
    await createWorkspace();
    process.env.TAVILY_API_KEY = "tavily-test-key-1234567890";
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          answer: "Tavily returned a concise answer.",
          results: [
            {
              title: "Tavily search docs",
              url: "https://docs.tavily.com/documentation/api-reference/endpoint/search",
              content: "Tavily search endpoint parameters.",
              published_date: "2026-06-01",
            },
          ],
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
          },
        },
      ),
    );

    vi.stubGlobal("fetch", fetchMock);

    const result = await executeWebSearch(
      "tavily",
      "  Tavily API automatic search parameters  ",
    );
    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;

    expect(result).toEqual({
      provider: "tavily",
      query: "Tavily API automatic search parameters",
      summary: "Tavily returned a concise answer.",
      results: [
        {
          title: "Tavily search docs",
          url: "https://docs.tavily.com/documentation/api-reference/endpoint/search",
          snippet: "Tavily search endpoint parameters.",
          date: "2026-06-01",
        },
      ],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.tavily.com/search",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: "Bearer tavily-test-key-1234567890",
          "Content-Type": "application/json",
        },
      }),
    );
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      query: "Tavily API automatic search parameters",
      auto_parameters: true,
      max_results: 8,
      include_answer: true,
      include_raw_content: false,
      include_images: false,
      include_favicon: false,
    });
  });

  it("runs Serper searches and normalizes organic result snippets", async () => {
    isolateEnvironment();
    await createWorkspace();
    process.env.SERPER_API_KEY = "serper-test-key-1234567890";
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          answerBox: {
            answer: "Serper returned a direct answer.",
          },
          organic: [
            {
              title: "Serper API docs",
              link: "https://serper.dev/",
              snippet: "Google Search API results.",
              date: "May 5, 2026",
            },
            {
              title: "",
              link: "https://example.invalid/missing-title",
            },
          ],
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
          },
        },
      ),
    );

    vi.stubGlobal("fetch", fetchMock);

    const result = await executeWebSearch(
      "serper",
      "  Serper API documentation  ",
      3,
    );

    expect(result).toEqual({
      provider: "serper",
      query: "Serper API documentation",
      summary: "Serper returned a direct answer.",
      results: [
        {
          title: "Serper API docs",
          url: "https://serper.dev/",
          snippet: "Google Search API results.",
          date: "May 5, 2026",
        },
      ],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://google.serper.dev/search",
      expect.objectContaining({
        method: "POST",
        headers: {
          "X-API-KEY": "serper-test-key-1234567890",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          q: "Serper API documentation",
          num: 3,
        }),
      }),
    );
  });

  it("rejects Serper searches when no API key is configured", async () => {
    isolateEnvironment();
    await createWorkspace();

    await expect(executeWebSearch("serper", "current docs")).rejects.toThrow(
      "Serper web search is not configured",
    );
  });
});
