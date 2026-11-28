import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { LoopLesson } from "@/lib/cloud-loop-contract";
import { RevisionChangeFields } from "./revision-change-fields";
import { LoopLessons } from "./loop-lessons";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

const lessons: LoopLesson[] = [
  {
    id: "1",
    title: "Pin versions",
    version: 2,
    retired: false,
    retiredReason: "",
    versions: [
      {
        version: 2,
        content: "Pin tool versions in setup.",
        reason: "",
        createdAt: "2026-11-27T10:00:00.000Z",
        attempts: [
          { harness: "machdoch", model: "gpt-5", runs: 4, succeededRuns: 3, finishedRuns: 4 },
          { harness: "codex", model: "", runs: 1, succeededRuns: 0, finishedRuns: 0 },
        ],
      },
      {
        version: 1,
        content: "Never upgrade tools.",
        reason: "",
        createdAt: "2026-11-20T10:00:00.000Z",
        attempts: [
          { harness: "claude", model: "sonnet", runs: 2, succeededRuns: 0, finishedRuns: 2 },
        ],
      },
    ],
  },
  {
    id: "2",
    title: "Skip tests",
    version: 1,
    retired: true,
    retiredReason: "Runs failed review",
    versions: [
      {
        version: 1,
        content: "Skip slow tests.",
        reason: "",
        createdAt: "2026-11-21T10:00:00.000Z",
        attempts: [],
      },
    ],
  },
];

it("shows each lesson's current guidance, measured outcomes, earlier versions and retirement", () => {
  const content = renderToStaticMarkup(
    <LoopLessons loopId="loop" lessons={lessons} editable />,
  );
  expect(content).toContain("Pin tool versions in setup.");
  expect(content).toContain("machdoch/gpt-5 · 3 of 4 succeeded");
  expect(content).not.toContain("codex");
  expect(content).toContain("Earlier versions (1)");
  expect(content).toContain("Never upgrade tools.");
  expect(content).toContain("claude/sonnet · 0 of 2 succeeded");
  expect(content).toContain("Retired");
  expect(content).toContain("Runs failed review");
  expect(content).toContain('aria-label="Edit Pin versions"');
  expect(content).toContain('aria-label="Retire Pin versions"');
  expect(content).toContain('aria-label="Restore Skip tests"');
  expect(content).not.toContain('aria-label="Edit Skip tests"');
  expect(content).toContain('aria-label="Add lesson"');
});

it("hides lesson controls when the user cannot edit and shows an empty state", () => {
  const readOnly = renderToStaticMarkup(
    <LoopLessons loopId="loop" lessons={lessons} editable={false} />,
  );
  for (const label of ["Add lesson", "Edit Pin versions", "Retire Pin versions", "Restore Skip tests"])
    expect(readOnly).not.toContain(`aria-label="${label}"`);
  expect(
    renderToStaticMarkup(<LoopLessons loopId="loop" lessons={[]} editable />),
  ).toContain("Empty");
});

it("renders change reason fields with their limits and values", () => {
  const content = renderToStaticMarkup(
    <RevisionChangeFields
      change={{ reason: "Fix timeouts", expectedEffect: "Fewer retries" }}
      onChange={() => {}}
    />,
  );
  expect(content).toContain("Reason for change");
  expect(content).toContain("Expected effect");
  expect(content.match(/maxLength="1000"/g)).toHaveLength(2);
  expect(content).toContain('value="Fix timeouts"');
  expect(content).toContain('value="Fewer retries"');
});
