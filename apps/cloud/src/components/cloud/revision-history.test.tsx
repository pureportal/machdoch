import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { LoopRevision } from "@/lib/cloud-loop-contract";
import { RevisionHistory } from "./revision-history";

const revision = (overrides: Partial<LoopRevision>): LoopRevision => ({
  revision: 1,
  createdAt: "2026-11-27T10:00:00.000Z",
  reason: "",
  expectedEffect: "",
  executorChanged: false,
  successDropped: false,
  runs: 0,
  succeededRuns: 0,
  finishedRuns: 0,
  costCents: 0,
  attentionRuns: 0,
  ...overrides,
});

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

it("shows reasons, expected effects, outcomes, cost and a drop after a model change", () => {
  const html = renderToStaticMarkup(
    <RevisionHistory
      revisions={[
        revision({
          revision: 3,
          reason: "Try a cheaper model",
          expectedEffect: "Same success rate",
          executorChanged: true,
          successDropped: true,
          runs: 4,
          succeededRuns: 1,
          finishedRuns: 4,
          costCents: 125,
          attentionRuns: 2,
        }),
        revision({ revision: 2 }),
      ]}
    />,
  );
  const content = text(html);
  expect(content).toContain("#3");
  expect(content).toContain("Model changed");
  expect(content).toContain("1 of 4 succeeded");
  expect(content).toContain("$1.25");
  expect(content).toContain("2 needed input");
  expect(content).toContain("Fewer successes");
  expect(content).toContain("Try a cheaper model");
  expect(content).toContain("Expected: Same success rate");
  expect(html).toContain('data-state="failed"');
});

it("omits empty facts for revisions without runs, reasons or changes", () => {
  const content = text(renderToStaticMarkup(<RevisionHistory revisions={[revision({})]} />));
  expect(content).toContain("#1");
  for (const absent of ["Model changed", "succeeded", "$", "needed input", "Fewer successes", "Expected:"])
    expect(content).not.toContain(absent);
});
