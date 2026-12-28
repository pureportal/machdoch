"use client";

import { holderCan } from "@/lib/cloud-permissions";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarRange, FolderKanban, Plus, Users } from "lucide-react";
import type {
  CloudProjectProgress,
  CloudWorkspace,
} from "@/lib/cloud-contract";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { IntentLink } from "./intent-link";
import { PageHeader } from "./page-header";
import { PlanningCreateDialog } from "./planning-create-dialog";
import { TeamDirectory, CycleDirectory } from "./planning-directory";
import { UpgradeLink } from "./upgrade-link";
import { ProjectTable, projectTabs, type ProjectTab } from "./project-table";
import { SearchField } from "./search-field";
import { ViewTabs } from "./view-tabs";
import type { CloudProjectUpdate } from "@/lib/cloud-project-update-contract";
import type { CloudInitiative } from "@/lib/cloud-initiative-contract";

const projectViews = (Object.keys(projectTabs) as ProjectTab[]).map((id) => ({
  id,
  label: projectTabs[id].label,
}));

export function PlanningCatalog({
  kind,
  workspace,
  progress = [],
  updates = [],
  initiatives = [],
}: {
  kind: "teams" | "projects" | "cycles";
  workspace: CloudWorkspace;
  progress?: CloudProjectProgress[];
  updates?: CloudProjectUpdate[];
  initiatives?: CloudInitiative[];
}) {
  const search = useSearchParams();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [teamId, setTeamId] = useState(() => {
    const requested = search.get("teamId") ?? "";
    return workspace.teams.some((team) => team.id === requested)
      ? requested
      : "";
  });
  const [tab, setTab] = useState<ProjectTab>("all");
  const labels = {
    teams: { title: "Teams", single: "team", icon: Users },
    projects: { title: "Projects", single: "project", icon: FolderKanban },
    cycles: { title: "Cycles", single: "cycle", icon: CalendarRange },
  }[kind];
  const writable = holderCan(workspace.actor, "planning.edit");
  const canCreate =
    writable &&
    (kind !== "teams" || holderCan(workspace.actor, "teams.manage"));
  const term = query.trim().toLowerCase();
  const statuses = kind === "projects" ? projectTabs[tab].statuses : null;
  const items = workspace[kind].filter(
    (item) =>
      (!teamId || ("teamId" in item && item.teamId === teamId)) &&
      (!statuses ||
        ("status" in item &&
          (statuses as readonly string[]).includes(item.status))) &&
      [
        item.name,
        "description" in item ? item.description : "",
        "key" in item ? item.key : "",
      ].some((value) => value.toLowerCase().includes(term)),
  );
  const visibleIds = new Set(items.map((item) => item.id));
  const filters = workspace[kind].length > 0 && (
    <>
      <SearchField label={`Search ${kind}`} value={query} onChange={setQuery} />
      {kind !== "teams" && workspace.teams.length > 1 && (
        <Select
          aria-label="Filter by team"
          value={teamId}
          onChange={(event) => setTeamId(event.target.value)}
        >
          <option value="">All teams</option>
          {workspace.teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </Select>
      )}
    </>
  );
  return (
    <>
      <PageHeader title={labels.title}>
        {kind !== "projects" && filters}
        {canCreate &&
          (kind === "teams" || workspace.teams.length > 0) &&
          (kind === "projects" && !workspace.plan.moreProjects ? (
            <UpgradeLink actor={workspace.actor} />
          ) : (
            <Button data-create="" onClick={() => setOpen(true)}>
              <Plus />
              New {labels.single}
            </Button>
          ))}
      </PageHeader>
      {kind === "projects" && workspace.projects.length > 0 && (
        <div className="cloud-toolbar">
          <ViewTabs
            label="Project views"
            tabs={projectViews}
            current={tab}
            onSelect={setTab}
          />
          <div className="cloud-toolbar-end">{filters}</div>
        </div>
      )}
      {!items.length ? (
        <div className="cloud-empty">
          <labels.icon aria-hidden="true" />
          <p>
            {workspace[kind].length
              ? `No matching ${kind}.`
              : `No ${kind} yet.`}
          </p>
          {(query || teamId || tab !== "all") && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setQuery("");
                setTeamId("");
                setTab("all");
              }}
            >
              Clear filters
            </Button>
          )}
          {kind !== "teams" && !workspace.teams.length && (
            <IntentLink className="underline" href="/cloud/teams">
              Create a team
            </IntentLink>
          )}
        </div>
      ) : kind === "projects" ? (
        <ProjectTable
          projects={workspace.projects.filter((item) =>
            visibleIds.has(item.id),
          )}
          workspace={workspace}
          progress={progress}
          updates={updates}
          initiatives={initiatives}
          writable={writable}
        />
      ) : kind === "teams" ? (
        <TeamDirectory
          teams={workspace.teams.filter((item) => visibleIds.has(item.id))}
          workspace={workspace}
        />
      ) : (
        <CycleDirectory
          cycles={workspace.cycles.filter((item) => visibleIds.has(item.id))}
          teams={workspace.teams}
        />
      )}
      <PlanningCreateDialog
        kind={kind}
        workspace={workspace}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
