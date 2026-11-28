export const minimumComparedRuns = 3;
export const significantDropPercentagePoints = 20;

export interface RevisionOutcome {
  revision: number;
  executor: string;
  finishedRuns: number;
  succeededRuns: number;
}

interface ExecutorPeriod {
  finishedRuns: number;
  succeededRuns: number;
}

function isSignificantDrop(
  current: ExecutorPeriod,
  previous: ExecutorPeriod,
): boolean {
  if (
    current.finishedRuns < minimumComparedRuns ||
    previous.finishedRuns < minimumComparedRuns
  )
    return false;
  const dropScaled =
    previous.succeededRuns * current.finishedRuns -
    current.succeededRuns * previous.finishedRuns;
  return (
    dropScaled * 100 >=
    significantDropPercentagePoints *
      previous.finishedRuns *
      current.finishedRuns
  );
}

export function compareExecutorPeriods<T extends RevisionOutcome>(
  revisions: T[],
): Array<T & { executorChanged: boolean; successDropped: boolean }> {
  const periods: Array<{ start: number } & ExecutorPeriod> = [];
  revisions.forEach((revision, index) => {
    if (index === 0 || revision.executor !== revisions[index - 1]!.executor)
      periods.push({ start: index, finishedRuns: 0, succeededRuns: 0 });
    const period = periods.at(-1)!;
    period.finishedRuns += revision.finishedRuns;
    period.succeededRuns += revision.succeededRuns;
  });
  const changed = new Set(periods.slice(1).map((period) => period.start));
  const dropped = new Set(
    periods.flatMap((period, index) =>
      index > 0 && isSignificantDrop(period, periods[index - 1]!)
        ? [period.start]
        : [],
    ),
  );
  return revisions.map((revision, index) => ({
    ...revision,
    executorChanged: changed.has(index),
    successDropped: dropped.has(index),
  }));
}
