import { describe, expect, it } from "vitest";
import { compareExecutorPeriods } from "./revision-periods";

const revision = (
  number: number,
  executor: string,
  succeededRuns: number,
  finishedRuns: number,
) => ({ revision: number, executor, succeededRuns, finishedRuns });

const flags = (revisions: ReturnType<typeof revision>[]) =>
  compareExecutorPeriods(revisions).map(
    ({ revision: number, executorChanged, successDropped }) => [
      number,
      executorChanged,
      successDropped,
    ],
  );

describe("compareExecutorPeriods", () => {
  it("handles empty and unchanged histories", () => {
    expect(compareExecutorPeriods([])).toEqual([]);
    expect(
      flags([revision(1, "machdoch|a", 5, 5), revision(2, "machdoch|a", 0, 5)]),
    ).toEqual([
      [1, false, false],
      [2, false, false],
    ]);
  });

  it("flags a success drop of at least 20 points after an executor change, including the exact boundary", () => {
    expect(
      flags([revision(1, "machdoch|a", 5, 5), revision(2, "machdoch|b", 4, 5)]),
    ).toEqual([
      [1, false, false],
      [2, true, true],
    ]);
    expect(
      flags([revision(1, "machdoch|a", 10, 10), revision(2, "codex|a", 9, 10)]),
    ).toEqual([
      [1, false, false],
      [2, true, false],
    ]);
  });

  it("does not compare periods with fewer than three finished runs", () => {
    expect(
      flags([revision(1, "machdoch|a", 2, 2), revision(2, "machdoch|b", 0, 3)]),
    ).toEqual([
      [1, false, false],
      [2, true, false],
    ]);
    expect(
      flags([revision(1, "machdoch|a", 3, 3), revision(2, "machdoch|b", 0, 2)]),
    ).toEqual([
      [1, false, false],
      [2, true, false],
    ]);
  });

  it("pools revisions that keep the same executor into one period", () => {
    expect(
      flags([
        revision(1, "machdoch|a", 2, 2),
        revision(2, "machdoch|a", 2, 2),
        revision(3, "machdoch|b", 1, 1),
        revision(4, "machdoch|b", 0, 2),
      ]),
    ).toEqual([
      [1, false, false],
      [2, false, false],
      [3, true, true],
      [4, false, false],
    ]);
  });

  it("compares each change only with the period directly before it", () => {
    expect(
      flags([
        revision(1, "machdoch|a", 0, 4),
        revision(2, "machdoch|b", 4, 4),
        revision(3, "machdoch|a", 1, 4),
      ]),
    ).toEqual([
      [1, false, false],
      [2, true, false],
      [3, true, true],
    ]);
  });

  it("does not flag an improvement or an equal rate", () => {
    expect(
      flags([
        revision(1, "machdoch|a", 1, 4),
        revision(2, "machdoch|b", 4, 4),
        revision(3, "machdoch|c", 4, 4),
      ]),
    ).toEqual([
      [1, false, false],
      [2, true, false],
      [3, true, false],
    ]);
  });
});
