import { useState } from "react";
import type { IssueCardView } from "../../server/pureportal/view-tools";
import { formatDay, label } from "../shared/format";
import { issueTone } from "../shared/tones";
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
import "./issue-card.css";

function IssueCard() {
  const { app, data, context, failed, setData } = useView<IssueCardView>(
    "issue-card",
    ["inline"],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [change, setChange] = useState<string | null>(null);
  useModelContext(app, change);

  if (!data)
    return <Pending failed={failed} message="Couldn’t load the issue." />;

  async function markDone(issue: IssueCardView) {
    if (!app) return;
    setSaving(true);
    setError("");
    try {
      await runWrite(app, "update_issue", {
        issueId: issue.id,
        statusCategory: "complete",
      });
      const updated = await callTool<IssueCardView>(app, "show_issue", {
        issueId: issue.id,
      });
      setData(updated);
      setChange(
        `The user moved ${updated.identifier} to ${updated.statusName}.`,
      );
    } catch (cause) {
      setError(errorMessage(cause, "Couldn’t update the issue."));
    } finally {
      setSaving(false);
    }
  }

  const locale = context.locale;
  const open = data.state !== "complete" && data.state !== "canceled";
  return (
    <main className="view">
      <header className="bar">
        <h1>
          <span className="muted">{data.identifier}</span> {data.title}
        </h1>
        <span className="badge" data-tone={issueTone(data.state)}>
          {data.statusName}
        </span>
      </header>
      <dl className="facts">
        <div>
          <dt>Priority</dt>
          <dd>{data.priority === "none" ? "–" : label(data.priority)}</dd>
        </div>
        <div>
          <dt>Due</dt>
          <dd>{data.dueOn ? formatDay(data.dueOn, locale) : "–"}</dd>
        </div>
        <div>
          <dt>Agent task</dt>
          <dd>{data.latestRun ? label(data.latestRun.state) : "–"}</dd>
        </div>
      </dl>
      <div className="actions">
        <OpenButton app={app} url={data.webUrl} />
        {app && (open || change !== null) ? (
          <button
            type="button"
            className="primary"
            data-inactive={open ? undefined : ""}
            disabled={saving}
            onClick={() => void markDone(data)}
          >
            <BusyLabel busy={saving} idleText="Mark done" busyText="Saving…" />
          </button>
        ) : null}
        <ErrorLine message={error} />
      </div>
    </main>
  );
}

mount(<IssueCard />);
