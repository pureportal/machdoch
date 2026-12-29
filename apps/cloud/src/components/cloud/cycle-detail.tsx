"use client";

import { holderCan } from "@/lib/cloud-permissions";
import { CalendarRange, Users } from "lucide-react";
import { CycleOverview } from "./cycle-overview";
import { CycleIssueView } from "./cycle-issue-view";
import { IntentLink } from "./intent-link";
import { IssueBreakdownCard } from "./issue-breakdown-card";
import { CycleDates } from "./cycle-dates";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CloudIssueSummary, CloudWorkspace } from "@/lib/cloud-contract";
import type { CycleBurnupPoint, CycleDetail } from "@/lib/cloud-cycle-contract";
import { CycleBurnupChart } from "./cycle-burnup-chart";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { api, call, ifMatch } from "@/api/client";
import { formReference } from "./api-client";
import { useAgentPageEntity } from "./agent/agent-shell";
import { PageHeader } from "./page-header";

export function CyclePlanning({
  detail,
  burnup,
  issues,
  workspace,
}: {
  detail: CycleDetail;
  burnup: CycleBurnupPoint[];
  issues: CloudIssueSummary[];
  workspace: CloudWorkspace;
}) {
  const { cycle, commitment } = detail;
  useAgentPageEntity({
    kind: "cycle",
    id: cycle.id,
    label: cycle.name,
    title: null,
  });
  const router = useRouter();
  const [action, setAction] = useState<"start" | "close" | null>(null);
  const writable = holderCan(workspace.actor, "planning.edit");
  const targets = workspace.cycles.filter(
    (candidate) =>
      candidate.teamId === cycle.teamId &&
      candidate.status === "planned" &&
      candidate.startsOn >= cycle.endsOn,
  );
  return (
    <>
      <PageHeader
        title={cycle.name}
        back={{ href: "/cloud/cycles", label: "Cycles" }}
        meta={
          <>
            <span className="cloud-cycle-status" data-status={cycle.status}>
              {cycle.status}
            </span>
            <span className="cloud-meta-item" title={cycle.timezone}>
              <CalendarRange size={14} aria-hidden="true" />
              <CycleDates cycle={cycle} />
            </span>
            <IntentLink
              className="cloud-meta-item"
              href={`/cloud/teams/${cycle.teamId}`}
            >
              <Users size={14} aria-hidden="true" />
              {workspace.teams.find((team) => team.id === cycle.teamId)?.name}
            </IntentLink>
          </>
        }
      >
        {writable && cycle.status === "planned" && (
          <Button onClick={() => open("start")}>Start cycle</Button>
        )}
        {writable && cycle.status === "active" && (
          <Button onClick={() => open("close")}>Complete cycle</Button>
        )}
      </PageHeader>
      <div className="cloud-cycle-page">
        <CycleIssueView cycle={cycle} issues={issues} workspace={workspace} />
        <aside className="cloud-cycle-sidebar" aria-label="Cycle details">
          <CycleOverview detail={detail} />
          <CycleBurnupChart cycle={cycle} points={burnup} />
          <IssueBreakdownCard issues={issues} workspace={workspace} />
          {cycle.status !== "planned" && (
            <details className="cloud-cycle-commitment">
              <summary>
                Original commitment · {commitment.length} issues
              </summary>
              <ul>
                {commitment.map((issue) => (
                  <li key={issue.id}>
                    <IntentLink href={`/cloud/issues/${issue.id}`}>
                      {issue.identifier} · {issue.title}
                    </IntentLink>
                    <span>{issue.estimatePoints ?? "—"} points</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </aside>
      </div>
      <FormDialog
        open={action !== null}
        onOpenChange={(value) => {
          if (!value) setAction(null);
        }}
        title={action === "start" ? "Start cycle" : "Complete cycle"}
        submitLabel={action === "start" ? "Start cycle" : "Complete cycle"}
        onSubmit={async (form) => {
          const request = {
            params: { path: { cycleId: cycle.id } },
            headers: ifMatch(cycle.revision),
          };
          await call(
            action === "start"
              ? api.POST("/cycles/{cycleId}/start", request)
              : api.POST("/cycles/{cycleId}/close", {
                  ...request,
                  body: {
                    carryoverCycleId: formReference(form, "carryoverCycleId"),
                  },
                }),
          );
          router.refresh();
        }}
      >
        {action === "start" ? (
          <p>
            The current issues and estimates will become this cycle’s original
            commitment.
          </p>
        ) : (
          <>
            <p>
              Unfinished issues will move to the selected cycle or leave this
              cycle.
            </p>
            <Field label="Move unfinished issues to" htmlFor="carryover-cycle">
              <Select id="carryover-cycle" name="carryoverCycleId">
                <option value="">No cycle</option>
                {targets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.name}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
      </FormDialog>
    </>
  );
}
