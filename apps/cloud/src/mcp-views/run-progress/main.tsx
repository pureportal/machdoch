import { useEffect, useState } from "react";
import type { RunProgressView } from "../../server/pureportal/view-tools";
import { formatDateTime, label } from "../shared/format";
import {
  callTool,
  errorMessage,
  runWrite,
  useModelContext,
  useView,
} from "../shared/use-view";
import {
  BusyLabel,
  ErrorLine,
  mount,
  OpenButton,
  Pending,
} from "../shared/view-shell";
import "./run-progress.css";

const STAGES = ["Queued", "Preparing", "Running", "Validating", "Publishing"];
const POLL_INTERVAL_MS = 3000;

type Tone = "accent" | "good" | "danger" | undefined;

function stateTone(run: RunProgressView): Tone {
  if (run.state === "succeeded") return "good";
  if (["failed", "timed_out"].includes(run.state)) return "danger";
  return run.active ? "accent" : undefined;
}

function describe(run: RunProgressView): string {
  return `Agent task${run.issueIdentifier ? ` for ${run.issueIdentifier}` : ""} changed to ${label(run.state)}.`;
}

function Stages({ stage, inactive }: { stage: number; inactive: boolean }) {
  const current = STAGES[stage] ?? "Done";
  return (
    <div className="stages" data-inactive={inactive ? "" : undefined}>
      <div
        className="stage-track"
        role="progressbar"
        aria-label="Stage"
        aria-valuemin={0}
        aria-valuemax={STAGES.length}
        aria-valuenow={stage}
        aria-valuetext={current}
      >
        {STAGES.map((name, index) => (
          <span
            key={name}
            className="stage"
            data-state={
              index < stage ? "done" : index === stage ? "current" : "pending"
            }
          />
        ))}
      </div>
      <span className="muted">
        {current} · {Math.min(stage + 1, STAGES.length)}/{STAGES.length}
      </span>
    </div>
  );
}

function RunProgress() {
  const { app, data, context, failed, setData } = useView<RunProgressView>(
    "run-progress",
    ["inline"],
  );
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [change, setChange] = useState<string | null>(null);
  useModelContext(app, change);

  useEffect(() => {
    if (!app || !data?.active) return;
    const timer = setTimeout(() => {
      callTool<RunProgressView>(app, "show_run", { runId: data.id }).then(
        (next) => {
          setError("");
          if (next.state !== data.state) setChange(describe(next));
          setData(next);
        },
        (cause: unknown) => {
          setError(errorMessage(cause, "Couldn’t refresh the task."));
          setAttempt((count) => count + 1);
        },
      );
    }, POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [app, data, attempt, setData]);

  if (!data)
    return <Pending failed={failed} message="Couldn’t load the task." />;

  async function cancel(run: RunProgressView) {
    if (!app) return;
    setCanceling(true);
    setError("");
    try {
      await runWrite(app, "cancel_run", { runId: run.id });
      const next = await callTool<RunProgressView>(app, "show_run", {
        runId: run.id,
      });
      setData(next);
      setChange(`The user canceled the task. ${describe(next)}`);
    } catch (cause) {
      setError(errorMessage(cause, "Couldn’t cancel the task."));
    } finally {
      setCanceling(false);
    }
  }

  const locale = context.locale;
  const cancelable =
    app !== null &&
    data.active &&
    !data.cancelRequested &&
    data.state !== "cancel_requested";
  return (
    <main className="view">
      <header className="bar">
        <h1>
          {data.issueIdentifier ? (
            <span className="muted">{data.issueIdentifier}</span>
          ) : null}{" "}
          {data.title}
        </h1>
        <span className="badge" data-tone={stateTone(data)} aria-live="polite">
          {label(data.state)}
        </span>
      </header>
      {data.stage === null && change === null ? null : (
        <Stages stage={data.stage ?? 0} inactive={data.stage === null} />
      )}
      <dl className="facts">
        <div className="wide">
          <dt>Latest activity</dt>
          <dd>{data.activity ?? "–"}</dd>
        </div>
        <div>
          <dt>Pull request</dt>
          <dd>
            {data.delivery?.pullRequestNumber
              ? `#${data.delivery.pullRequestNumber} · ${label(data.delivery.state)}`
              : "–"}
          </dd>
        </div>
        <div>
          <dt>{data.active ? "Deadline" : "Started"}</dt>
          <dd>
            {formatDateTime(
              data.active ? data.deadlineAt : data.createdAt,
              locale,
            )}
          </dd>
        </div>
      </dl>
      <div className="actions">
        <OpenButton app={app} url={data.webUrl} />
        {cancelable || change !== null ? (
          <button
            type="button"
            data-inactive={cancelable ? undefined : ""}
            disabled={canceling}
            onClick={() => void cancel(data)}
          >
            <BusyLabel
              busy={canceling}
              idleText="Cancel task"
              busyText="Canceling…"
            />
          </button>
        ) : null}
        <ErrorLine message={error} />
      </div>
    </main>
  );
}

mount(<RunProgress />);
