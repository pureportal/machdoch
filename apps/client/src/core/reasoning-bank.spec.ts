import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLocalReasoningBank,
  getReasoningBankPath,
  MAX_LESSON_ATTEMPTS,
  retrieveReasoningLessons,
  type ReasoningLessonCandidate,
} from "./reasoning-bank.js";

const roots: string[] = [];
const testSource = { provider: "openai", model: "fixture" };
const DAY_MILLISECONDS = 86_400_000;
const invalidApplicabilities: unknown[] = [
  null,
  { taskTerms: "schema" },
  { excludedTaskTerms: [" "] },
  { maxAgeDays: -1 },
  { verifiedAt: -1 },
  { enabled: "yes" },
  { unknownRule: true },
];

const createWorkspace = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "machdoch-reasoning-bank-"));
  roots.push(root);
  return root;
};

const lesson = (
  overrides: Partial<ReasoningLessonCandidate> = {},
): ReasoningLessonCandidate => ({
  title: "Verify generated contracts after schema changes",
  description:
    "When a runtime schema changes, regenerate bindings before tests.",
  content:
    "After editing the runtime schema, regenerate TypeScript and Rust contracts before running verification because stale bindings can hide integration errors.",
  triggerTerms: ["runtime schema", "generated bindings"],
  outcome: "success",
  confidence: 0.8,
  ...overrides,
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("local ReasoningBank", () => {
  it("persists, consolidates, and retrieves a transferable lesson", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const [first] = await bank.consolidate([lesson()], testSource);
    expect(first).toBeDefined();

    const [second] = await bank.consolidate([
      lesson({ confidence: 0.9, triggerTerms: ["schema", "bindings"] }),
    ], testSource);
    expect(second?.id).toBe(first?.id);
    expect(second?.evidenceCount).toBe(2);
    expect(second?.triggerTerms).toContain("bindings");

    const reloaded = await createLocalReasoningBank(root).load();
    expect(reloaded).toHaveLength(1);
    expect(
      retrieveReasoningLessons(
        "Update the runtime schema and bindings",
        reloaded,
      ),
    ).toHaveLength(1);
    expect(retrieveReasoningLessons("Paint a landscape", reloaded)).toEqual([]);
  });

  it("normalizes applicability on write and read and preserves it on disk", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const now = Date.now();
    const applicability = {
      taskTerms: [" Runtime   Schema ", "runtime schema"],
      excludedTaskTerms: [" Prototype "],
      maxAgeDays: 7,
      verifiedAt: now - 1_000,
      expiresAt: now + DAY_MILLISECONDS,
      enabled: true,
    };
    const expected = {
      ...applicability,
      taskTerms: ["runtime schema"],
      excludedTaskTerms: ["prototype"],
    };
    const [stored] = await bank.consolidate([lesson({ applicability })], testSource);
    expect(stored?.applicability).toEqual(expected);
    const path = getReasoningBankPath(root);
    const document = JSON.parse(await readFile(path, "utf8"));
    expect(document.lessons[0].applicability).toEqual(expected);
    expect(await createLocalReasoningBank(root).load()).toEqual([stored]);

    document.lessons[0].applicability = applicability;
    await writeFile(path, JSON.stringify(document));
    expect((await bank.load())[0]?.applicability).toEqual(expected);
  });

  it("rejects invalid applicability without changing persisted lessons", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    await bank.consolidate([lesson()], testSource);
    const path = getReasoningBankPath(root);
    const before = await readFile(path, "utf8");

    for (const applicability of invalidApplicabilities) {
      await expect(
        bank.consolidate([
          lesson({ title: "A valid candidate must not be partially persisted" }),
          lesson({
            applicability: applicability as ReasoningLessonCandidate["applicability"],
          }),
        ], testSource),
      ).rejects.toThrow("Invalid ReasoningBank lesson candidate");
      expect(await readFile(path, "utf8")).toBe(before);
    }
  });

  it("rejects malformed applicability in persisted lessons", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const [stored] = await bank.consolidate([lesson()], testSource);
    const path = getReasoningBankPath(root);

    for (const applicability of invalidApplicabilities) {
      await writeFile(
        path,
        JSON.stringify({
          version: 1,
          lessons: [{ ...stored, applicability }],
        }),
      );
      await expect(bank.load()).rejects.toThrow(
        "Unsupported ReasoningBank document",
      );
    }
  });

  it("gates task conditions, exclusions, expiration and disabled lessons before ranking", async () => {
    const root = await createWorkspace();
    const [stored] = await createLocalReasoningBank(root).consolidate([lesson()], testSource);
    const now = Date.now();
    const query = "Update the runtime schema and generated bindings";
    const rules = [
      { taskTerms: ["schema", "rust"] },
      { excludedTaskTerms: ["bindings"] },
      { expiresAt: now - 1 },
      { maxAgeDays: 1, verifiedAt: now - 2 * DAY_MILLISECONDS },
      { enabled: false },
    ];
    const highlyRated = { ...stored!, confidence: 1, helpfulCount: 100 };
    expect(retrieveReasoningLessons(query, [highlyRated])).toHaveLength(1);

    for (const applicability of rules) {
      expect(
        retrieveReasoningLessons(query, [{ ...highlyRated, applicability }]),
      ).toEqual([]);
    }
    expect(
      retrieveReasoningLessons(query, [
        {
          ...highlyRated,
          applicability: {
            taskTerms: ["runtime schema", "bindings"],
            excludedTaskTerms: ["prototype"],
          },
        },
      ]),
    ).toHaveLength(1);
  });

  it("keeps durable lessons eligible and treats trigger terms as search aliases", async () => {
    const root = await createWorkspace();
    const [stored] = await createLocalReasoningBank(root).consolidate([
      lesson({
        triggerTerms: ["contract synchronization", "schema migration"],
        applicability: { verifiedAt: Date.now() - 3_650 * DAY_MILLISECONDS },
      }),
    ], testSource);
    expect(
      retrieveReasoningLessons("contract synchronization", [stored!]),
    ).toHaveLength(1);
    expect(retrieveReasoningLessons("Paint a landscape", [stored!])).toEqual([]);
    expect(stored?.applicability?.maxAgeDays).toBeUndefined();
  });

  it("preserves the evidence date and age rule through repeated lessons and feedback", async () => {
    const root = await createWorkspace();
    const now = Date.now();
    const verifiedAt = now - 10 * DAY_MILLISECONDS;
    const clock = vi.spyOn(Date, "now").mockReturnValue(verifiedAt);
    const bank = createLocalReasoningBank(root);
    const [stored] = await bank.consolidate([
      lesson({ applicability: { taskTerms: ["schema"], maxAgeDays: 7 } }),
    ], testSource);
    clock.mockReturnValue(now);
    const [refreshed] = await bank.consolidate([
      lesson({ applicability: { verifiedAt: now } }),
    ], testSource);
    expect(refreshed?.id).toBe(stored?.id);
    expect(refreshed?.updatedAt).toBe(now);
    expect(refreshed?.applicability).toEqual({
      taskTerms: ["schema"],
      maxAgeDays: 7,
      verifiedAt,
    });

    await bank.consolidate([lesson()], testSource);
    await bank.recordRetrieval([stored!.id]);
    await bank.recordOutcome([stored!], "success", testSource, new Set());
    const reloaded = await createLocalReasoningBank(root).load();
    expect(reloaded[0]?.applicability).toEqual(refreshed?.applicability);
    expect(
      retrieveReasoningLessons("Update runtime schema and bindings", reloaded),
    ).toEqual([]);
  });

  it("records reuse outcomes and allows a lesson to be removed", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const [stored] = await bank.consolidate([
      lesson({ outcome: "failure", title: "Avoid stale generated contracts" }),
    ], testSource);
    expect(stored).toBeDefined();
    await bank.recordOutcome([stored!], "success", testSource, new Set());
    await bank.recordOutcome([stored!], "failure", testSource, new Set());
    expect((await bank.load())[0]).toMatchObject({
      helpfulCount: 1,
      harmfulCount: 1,
    });
    expect(
      (await bank.load())[0]?.attempts?.map(({ outcome }) => outcome),
    ).toEqual(["failure", "success", "failure"]);
    await bank.recordOutcome(
      [stored!],
      "success",
      { provider: "anthropic", model: "other" },
      new Set([stored!.id]),
    );
    expect((await bank.load())[0]?.helpfulCount).toBe(2);
    expect((await bank.load())[0]?.attempts).toHaveLength(3);
    for (let index = 0; index < 10; index++)
      await bank.recordOutcome(
        [stored!],
        "success",
        { provider: "anthropic", model: `model-${index}` },
        new Set(),
      );
    expect(
      (await bank.load())[0]?.attempts?.map(({ model }) => model),
    ).toEqual(Array.from({ length: 8 }, (_, index) => `model-${index + 2}`));
    expect(await bank.forget(stored!.id)).toBe(true);
    expect(await bank.load()).toEqual([]);
  });

  it("records unique prompt retrievals and resets usage for revised guidance", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const [stored] = await bank.consolidate([lesson()], testSource);

    await bank.recordRetrieval([stored!.id, stored!.id, "unknown"]);
    const [retrieved] = await bank.load();
    expect(retrieved?.retrievalCount).toBe(1);
    expect(retrieved?.lastRetrievedAt).toEqual(expect.any(Number));

    const [revised] = await bank.consolidate([
      lesson({
        content:
          "After editing a runtime schema, regenerate both language contracts and inspect their diff before type checking to catch stale bindings.",
      }),
    ], testSource);
    expect(revised?.id).toBe(stored?.id);
    expect(revised?.retrievalCount).toBe(0);
    expect(revised?.lastRetrievedAt).toBeUndefined();
  });

  it("suppresses harmful guidance and reconsiders revised content", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const [stored] = await bank.consolidate([lesson()], testSource);
    await bank.recordOutcome([stored!], "failure", testSource, new Set());

    expect(
      retrieveReasoningLessons(
        "Update runtime schema and bindings",
        await bank.load(),
      ),
    ).toEqual([]);

    const [revised] = await bank.consolidate([
      lesson({
        content:
          "After changing a runtime schema, inspect the generated contract diff and regenerate any stale bindings before verification.",
        triggerTerms: ["contract diff"],
        confidence: 0.6,
      }),
    ], testSource);
    expect(revised?.id).toBe(stored!.id);
    expect(revised?.revisions).toEqual([
      {
        content: stored!.content,
        helpfulCount: 0,
        harmfulCount: 1,
        replacedAt: revised!.updatedAt,
      },
    ]);
    expect(revised).toMatchObject({
      content:
        "After changing a runtime schema, inspect the generated contract diff and regenerate any stale bindings before verification.",
      triggerTerms: ["contract diff"],
      confidence: 0.6,
      evidenceCount: 2,
      helpfulCount: 0,
      harmfulCount: 0,
      createdAt: stored!.createdAt,
    });
    expect(
      revised?.attempts?.map(({ outcome, content }) => [outcome, content]),
    ).toEqual([
      [stored!.outcome, stored!.content],
      ["failure", stored!.content],
      [revised!.outcome, revised!.content],
    ]);
    await bank.recordOutcome([stored!], "success", testSource, new Set());
    const credited = (await bank.load())[0];
    expect(credited?.helpfulCount).toBe(0);
    expect(credited?.revisions?.[0]).toMatchObject({
      helpfulCount: 1,
      harmfulCount: 1,
    });
    expect(credited?.attempts?.at(-1)).toMatchObject({
      outcome: "success",
      content: stored!.content,
    });
    await bank.recordOutcome(
      [{ id: stored!.id, content: "Content that was never stored here." }],
      "failure",
      testSource,
      new Set(),
    );
    expect((await bank.load())[0]).toEqual(credited);
    await bank.recordOutcome([revised!], "success", testSource, new Set());
    expect((await bank.load())[0]?.helpfulCount).toBe(1);
    expect(
      retrieveReasoningLessons(
        "Update runtime schema and bindings",
        await bank.load(),
      ),
    ).toHaveLength(1);
  });

  it("keeps a failure beside the successful strategy with the same title and merges attempts per outcome", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const [first] = await bank.consolidate([lesson()], testSource);
    expect(first?.attempts).toEqual([
      {
        outcome: "success",
        content: first!.content,
        provider: "openai",
        model: "fixture",
        recordedAt: first!.createdAt,
      },
    ]);

    const [failed] = await bank.consolidate(
      [
        lesson({
          title: "  verify GENERATED contracts after schema changes! ",
          outcome: "failure",
          content:
            "After a runtime schema change, compare generated contracts with the schema before trusting a passing test run, because stale bindings passed once.",
          confidence: 0.85,
        }),
      ],
      { provider: "codex-cli", model: "gpt-fixture" },
    );
    expect(failed?.id).not.toBe(first!.id);
    expect(failed).toMatchObject({ outcome: "failure", evidenceCount: 1 });
    const afterFailure = await bank.load();
    expect(afterFailure).toHaveLength(2);
    expect(afterFailure.find((entry) => entry.id === first!.id)).toEqual(first);

    const [repeated] = await bank.consolidate(
      [
        lesson({
          outcome: "failure",
          content:
            "After a runtime schema change, diff generated contracts against the schema and regenerate them before any test run.",
          confidence: 0.9,
        }),
      ],
      { provider: "anthropic", model: "sonnet" },
    );
    expect(repeated?.id).toBe(failed!.id);
    expect(repeated?.revisions?.map(({ content }) => content)).toEqual([
      failed!.content,
    ]);
    expect(
      repeated?.attempts?.map(({ outcome, provider }) => [outcome, provider]),
    ).toEqual([
      ["failure", "codex-cli"],
      ["failure", "anthropic"],
    ]);

    const [kept] = await bank.consolidate(
      [lesson({ content: "A weaker rewrite of the same strategy that should not replace it.", confidence: 0.3 })],
      testSource,
    );
    expect(kept?.id).toBe(first!.id);
    expect(kept?.content).toBe(first!.content);
    expect(kept?.attempts?.at(-1)).toMatchObject({
      outcome: "success",
      content: "A weaker rewrite of the same strategy that should not replace it.",
    });
    expect(await bank.load()).toHaveLength(2);
  });

  it("caps the attempt history at the most recent attempts", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    for (let index = 0; index < MAX_LESSON_ATTEMPTS + 3; index++)
      await bank.consolidate([lesson()], { provider: "openai", model: `model-${index}` });
    const [stored] = await bank.load();
    expect(stored?.evidenceCount).toBe(MAX_LESSON_ATTEMPTS + 3);
    expect(stored?.attempts?.map((attempt) => attempt.model)).toEqual(
      Array.from({ length: MAX_LESSON_ATTEMPTS }, (_, index) => `model-${index + 3}`),
    );
  });

  it("loads lessons saved without attempts and rejects malformed attempts", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    const [stored] = await bank.consolidate([lesson()], testSource);
    const path = getReasoningBankPath(root);
    const { attempts: _attempts, ...withoutAttempts } = stored!;
    await writeFile(path, JSON.stringify({ version: 1, lessons: [withoutAttempts] }));
    expect((await bank.load())[0]?.attempts).toBeUndefined();
    const [merged] = await bank.consolidate([lesson()], testSource);
    expect(merged?.attempts).toHaveLength(1);

    for (const attempts of [
      {},
      [{ outcome: "unknown", content: "x", provider: "openai", model: "m", recordedAt: 1 }],
      [{ outcome: "success", content: "x", provider: "openai", recordedAt: 1 }],
      [{ outcome: "success", content: "x", provider: "openai", model: "m", recordedAt: Number.NaN }],
    ]) {
      await writeFile(path, JSON.stringify({ version: 1, lessons: [{ ...stored, attempts }] }));
      await expect(bank.load()).rejects.toThrow("Unsupported ReasoningBank document");
    }
  });

  it("ranks lessons proven only on another provider below equal lessons from the current one", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);
    await bank.consolidate([lesson({ title: "Regenerate bindings for schema edits" })], {
      provider: "claude-cli",
      model: "opus",
    });
    await bank.consolidate([lesson()], { provider: "codex-cli", model: "gpt" });
    const lessons = await bank.load();
    const query = "Update the runtime schema and generated bindings";
    const order = (provider?: string) =>
      retrieveReasoningLessons(query, lessons, provider ? { provider } : {}).map(
        (entry) => entry.attempts?.[0]?.provider,
      );
    expect(order("codex-cli")[0]).toBe("codex-cli");
    expect(order("claude-cli")[0]).toBe("claude-cli");
    const [withoutHistory] = lessons.map(({ attempts: _attempts, ...entry }) => entry);
    expect(
      retrieveReasoningLessons(query, [withoutHistory!], { provider: "openai" }),
    ).toHaveLength(1);
  });

  it("counts duplicate candidates from one review only once", async () => {
    const root = await createWorkspace();
    const stored = await createLocalReasoningBank(root).consolidate([
      lesson(),
      lesson({ confidence: 0.9 }),
    ], testSource);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ confidence: 0.9, evidenceCount: 1 });
  });

  it("rejects invalid candidates before changing the stored bank", async () => {
    const root = await createWorkspace();
    const bank = createLocalReasoningBank(root);

    await expect(
      bank.consolidate([lesson({ title: "    ", confidence: Number.NaN })], testSource),
    ).rejects.toThrow("Invalid ReasoningBank lesson candidate");
    expect(await bank.load()).toEqual([]);
  });

  it("preserves concurrent writes from separate local bank instances", async () => {
    const root = await createWorkspace();
    await Promise.all([
      createLocalReasoningBank(root).consolidate([lesson()], testSource),
      createLocalReasoningBank(root).consolidate([
        lesson({
          title: "Check failure output before retrying",
          description: "Use the first failure to choose a targeted retry.",
          content:
            "Before repeating a failed command, inspect its output and change the next action to address the observed cause.",
          triggerTerms: ["retry", "failure output"],
          outcome: "failure",
        }),
      ], testSource),
    ]);
    expect(await createLocalReasoningBank(root).load()).toHaveLength(2);
  });

  it("rejects malformed persisted lessons", async () => {
    const root = await createWorkspace();
    const path = getReasoningBankPath(root);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify({ version: 1, lessons: [{}] }));
    await expect(createLocalReasoningBank(root).load()).rejects.toThrow(
      "Unsupported ReasoningBank document",
    );

    await writeFile(path, "null");
    await expect(createLocalReasoningBank(root).load()).rejects.toThrow(
      "Unsupported ReasoningBank document",
    );

    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        lessons: [
          {
            ...lesson(),
            id: "test",
            evidenceCount: 1,
            helpfulCount: -1,
            harmfulCount: 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      }),
    );
    await expect(createLocalReasoningBank(root).load()).rejects.toThrow(
      "Unsupported ReasoningBank document",
    );
  });
});
