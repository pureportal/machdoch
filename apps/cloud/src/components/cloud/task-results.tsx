"use client";

import { useState } from "react";
import { FolderKanban, Search } from "lucide-react";
import {
  runStates,
  type CloudRun,
} from "@machdoch/fleet-protocol/cloud-execution";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import { Select } from "@/components/ui/select";
import { IntentLink } from "./intent-link";
import { SearchField } from "./search-field";
import { TaskBadge } from "./task-state";
import { Timestamp } from "./timestamp";

export function TaskResults({
  runs,
  filterable,
  workspace,
}: {
  runs: CloudRun[];
  filterable: boolean;
  workspace: CloudWorkspace;
}) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState("");
  const visible = runs.filter(
    (run) =>
      (!state || run.state === state) &&
      run.title.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <>
      {filterable && (
        <div className="cloud-toolbar">
          <div className="cloud-toolbar-end">
            <SearchField
              label="Search tasks"
              value={query}
              onChange={setQuery}
            />
            <Select
              aria-label="Filter tasks by status"
              value={state}
              onChange={(event) => setState(event.target.value)}
            >
              <option value="">All statuses</option>
              {runStates.map((value) => (
                <option key={value} value={value}>
                  {value[0]!.toUpperCase() +
                    value.slice(1).replaceAll("_", " ")}
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
      <p className="sr-only" role="status">
        {visible.length} {visible.length === 1 ? "task" : "tasks"}
      </p>
      {visible.length ? (
        <ul className="cloud-task-list" aria-label="AI tasks">
          {visible.map((run) => (
            <li key={run.id}>
              <IntentLink
                className="cloud-task-row"
                data-list-item=""
                href={`/cloud/tasks/${run.id}`}
              >
                <div className="cloud-task-row-title">
                  <span className="cloud-issue-title">{run.title}</span>
                </div>
                <TaskBadge run={run} />
                <span className="cloud-task-project">
                  <FolderKanban size={14} aria-hidden="true" />
                  {
                    workspace.projects.find(
                      (project) => project.id === run.projectId,
                    )?.name
                  }
                </span>
                <span className="cloud-task-created">
                  <span className="sr-only">Created </span>
                  <Timestamp value={run.createdAt} />
                </span>
              </IntentLink>
            </li>
          ))}
        </ul>
      ) : (
        <div className="cloud-empty">
          <Search aria-hidden="true" />
          <p>No matching tasks.</p>
        </div>
      )}
    </>
  );
}
