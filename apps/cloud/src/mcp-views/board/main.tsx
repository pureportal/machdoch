import { useState } from "react";
import type { BoardView } from "../../server/pureportal/view-tools";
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
  FullscreenButton,
  mount,
  OpenButton,
  Pending,
} from "../shared/view-shell";
import "./board.css";

type Column = BoardView["columns"][number];
type Issue = Column["issues"][number];

const GROUPS = [
  { name: "To do", categories: ["backlog", "ready"] },
  { name: "In progress", categories: ["active"] },
  { name: "Blocked", categories: ["blocked"] },
  { name: "In review", categories: ["review"] },
  { name: "Done", categories: ["complete"] },
];

function moved(board: BoardView, issue: Issue, target: Column): BoardView {
  return {
    ...board,
    columns: board.columns.map((column) => ({
      ...column,
      issues:
        column.statusId === target.statusId
          ? [issue, ...column.issues.filter((entry) => entry.id !== issue.id)]
          : column.issues.filter((entry) => entry.id !== issue.id),
    })),
  };
}

function Summary({ board }: { board: BoardView }) {
  return (
    <dl className="facts">
      {GROUPS.map((group) => (
        <div key={group.name}>
          <dt>{group.name}</dt>
          <dd className="count">
            {board.columns
              .filter((column) => group.categories.includes(column.category))
              .reduce((total, column) => total + column.issues.length, 0)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Board() {
  const { app, data, context, failed, setData } = useView<BoardView>("board", [
    "inline",
    "fullscreen",
  ]);
  const [selected, setSelected] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [change, setChange] = useState<string | null>(null);
  useModelContext(app, change);

  if (!data)
    return <Pending failed={failed} message="Couldn’t load the board." />;
  const board = data;

  function select(issue: Issue, column: Column) {
    setSelected(issue.id);
    setChange(
      `The user selected ${issue.identifier} ${issue.title} (${column.name}) on the ${board.teamName} board.`,
    );
  }

  async function move(issue: Issue, target: Column) {
    if (!app || moving) return;
    setMoving(issue.id);
    setError("");
    setData(moved(board, issue, target));
    try {
      await runWrite(app, "update_issue", {
        issueId: issue.id,
        status: { id: target.statusId, revision: target.revision },
      });
      setData(
        await callTool<BoardView>(app, "show_board", { teamId: board.teamId }),
      );
      setChange(
        `The user moved ${issue.identifier} to ${target.name} on the ${board.teamName} board.`,
      );
    } catch (cause) {
      setData(board);
      setError(errorMessage(cause, `Couldn’t move ${issue.identifier}.`));
    } finally {
      setMoving(null);
    }
  }

  function drop(target: Column) {
    const source = board.columns.find((column) =>
      column.issues.some((issue) => issue.id === dragged),
    );
    const issue = source?.issues.find((entry) => entry.id === dragged);
    setDragged(null);
    if (issue && source && source.statusId !== target.statusId)
      void move(issue, target);
  }

  if (context.displayMode !== "fullscreen")
    return (
      <main className="view">
        <header className="bar">
          <h1>{board.teamName}</h1>
        </header>
        <Summary board={board} />
        <div className="actions">
          <FullscreenButton app={app} context={context} />
          <OpenButton app={app} url={board.webUrl} />
        </div>
      </main>
    );

  const locale = context.locale;
  return (
    <main className="view board-view">
      <header className="bar">
        <h1>{board.teamName}</h1>
        <OpenButton app={app} url={board.webUrl} />
      </header>
      {error && (
        <p className="error board-error" role="alert">
          {error}
        </p>
      )}
      <div className="columns">
        {board.columns.map((column, index) => {
          const previous = board.columns[index - 1];
          const next = board.columns[index + 1];
          return (
            <section
              key={column.statusId}
              className="column"
              aria-labelledby={`column-${column.statusId}`}
              data-drop={dragged ? "ready" : undefined}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                drop(column);
              }}
            >
              <h2 id={`column-${column.statusId}`} className="column-title">
                <span className="badge" data-tone={issueTone(column.category)}>
                  {column.name}
                </span>
                <span className="muted">{column.issues.length}</span>
              </h2>
              <ul className="cards">
                {column.issues.map((issue) => (
                  <li
                    key={issue.id}
                    className="card"
                    draggable={moving === null}
                    data-selected={selected === issue.id ? "true" : undefined}
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/plain", issue.id);
                      setDragged(issue.id);
                    }}
                    onDragEnd={() => setDragged(null)}
                  >
                    <button
                      type="button"
                      className="card-main"
                      aria-pressed={selected === issue.id}
                      onClick={() => select(issue, column)}
                    >
                      <span className="muted">{issue.identifier}</span>
                      <span className="card-title">{issue.title}</span>
                      <span className="card-meta muted">
                        {[
                          issue.priority === "none"
                            ? null
                            : label(issue.priority),
                          issue.dueOn ? formatDay(issue.dueOn, locale) : null,
                          issue.aiAssigned ? "Agent" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </button>
                    <div className="card-moves">
                      {previous ? (
                        <button
                          type="button"
                          aria-label={`Move ${issue.identifier} to ${previous.name}`}
                          disabled={moving !== null}
                          onClick={() => void move(issue, previous)}
                        >
                          ←
                        </button>
                      ) : null}
                      {next ? (
                        <button
                          type="button"
                          aria-label={`Move ${issue.identifier} to ${next.name}`}
                          disabled={moving !== null}
                          onClick={() => void move(issue, next)}
                        >
                          →
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </main>
  );
}

mount(<Board />);
