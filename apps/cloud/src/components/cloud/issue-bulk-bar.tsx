"use client";

import { Archive, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CloudIssueSummary, CloudWorkspace } from "@/lib/cloud-contract";
import type { ApplyChange } from "./issue-cells";
import {
  assigneeOptions,
  cycleOptions,
  estimateOptions,
  priorityOptions,
  projectOptions,
  referenceValue,
  statusChange,
  statusOptions,
  assigneeChange,
} from "./issue-properties";
import { PropertyMenu, type PropertyOption } from "./property-menu";

function BulkMenu({
  label,
  property,
  options,
  onSelect,
}: {
  label: string;
  property: string;
  options: PropertyOption[];
  onSelect: (value: string) => void;
}) {
  return (
    <PropertyMenu label={label} options={options} onSelect={onSelect}>
      <Button variant="ghost" size="sm" data-property={property}>
        {label}
      </Button>
    </PropertyMenu>
  );
}

export function IssueBulkBar({
  issues,
  workspace,
  apply,
  onClear,
}: {
  issues: CloudIssueSummary[];
  workspace: CloudWorkspace;
  apply: ApplyChange;
  onClear: () => void;
}) {
  const teamIds = [...new Set(issues.map((issue) => issue.teamId))];
  const teamId = teamIds.length === 1 ? teamIds[0] : undefined;
  return (
    <div
      className="cloud-bulk-bar"
      role="toolbar"
      aria-label="Selected issues"
      data-bulk-bar=""
    >
      <span className="cloud-bulk-count">{issues.length} selected</span>
      <BulkMenu
        label="Status"
        property="status"
        options={statusOptions(workspace, teamIds)}
        onSelect={(value) => apply(issues, statusChange(value))}
      />
      <BulkMenu
        label="Priority"
        property="priority"
        options={priorityOptions}
        onSelect={(value) =>
          apply(issues, { priority: value as CloudIssueSummary["priority"] })
        }
      />
      <BulkMenu
        label="Assignee"
        property="assignee"
        options={assigneeOptions(workspace)}
        onSelect={(value) => apply(issues, assigneeChange(value))}
      />
      {teamId && (
        <>
          <BulkMenu
            label="Project"
            property="project"
            options={projectOptions(workspace, teamId)}
            onSelect={(value) =>
              apply(issues, { projectId: referenceValue(value) })
            }
          />
          <BulkMenu
            label="Cycle"
            property="cycle"
            options={cycleOptions(workspace, teamId)}
            onSelect={(value) =>
              apply(issues, { cycleId: referenceValue(value) })
            }
          />
          <BulkMenu
            label="Estimate"
            property="estimate"
            options={estimateOptions(
              workspace.teams.find((team) => team.id === teamId),
            )}
            onSelect={(value) =>
              apply(issues, { estimate: referenceValue(value) })
            }
          />
        </>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => apply(issues, { archived: !issues[0]!.archived })}
      >
        <Archive />
        {issues[0]!.archived ? "Restore" : "Archive"}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Clear selection"
        onClick={onClear}
      >
        <X />
      </Button>
    </div>
  );
}
