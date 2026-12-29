import { notFound } from "next/navigation";
import { ProjectDetail } from "@/components/cloud/project-detail";
import { cloudId } from "@/lib/cloud-contract";
import { holderCan } from "@/lib/cloud-permissions";
import { withoutIssueFilterFields } from "@/lib/issue-filter-editing";
import { parseIssueFilterTree } from "@/lib/issue-filter-model";
import { isCloudError } from "@/server/cloud/access";
import { requireCloudWorkspace } from "@/server/cloud/page-auth";
import { labelView } from "@/server/views/labels";

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const id = cloudId.safeParse((await params).projectId);
  if (!id.success) notFound();
  const filter = withoutIssueFilterFields(
    parseIssueFilterTree(await searchParams),
    ["project"],
  );
  const projectCondition = {
    field: "project" as const,
    negated: false,
    values: [id.data],
  };
  const { runtime, actor, workspace } = await requireCloudWorkspace();
  try {
    const [
      project,
      progress,
      projectIssues,
      filteredIssues,
      milestones,
      runs,
      clients,
      updates,
      drafts,
      profiles,
      favorites,
      labels,
    ] = await Promise.all([
      runtime.projects.get(actor, id.data),
      runtime.projects.progress(actor),
      runtime.planning.listIssueSummaries(actor, {
        conditions: [projectCondition],
      }),
      filter.conditions.length || filter.groups.length
        ? runtime.planning.listIssueSummaries(actor, {
            conditions: [projectCondition, ...filter.conditions],
            groups: filter.groups,
          })
        : null,
      runtime.milestones.list(actor, id.data),
      runtime.execution.runs.listForProject(actor, id.data),
      runtime.execution.workers.listForProject(actor, id.data),
      runtime.projectUpdates.list(actor, id.data),
      holderCan(workspace.actor, "planning.edit")
        ? runtime.projectUpdates.drafts(actor, id.data)
        : [],
      runtime.execution.profiles.list(actor, id.data),
      runtime.favorites.list(actor),
      runtime.labels.listVisible(actor),
    ]);
    return (
      <ProjectDetail
        project={project}
        progress={progress.find((entry) => entry.projectId === id.data)}
        issues={filteredIssues ?? projectIssues}
        projectIssues={projectIssues}
        labels={labels
          .filter((label) => label.teamId === project.teamId)
          .map((label) => labelView(runtime.origin, label))}
        milestones={milestones}
        runs={runs}
        clients={clients}
        updates={updates}
        drafts={drafts}
        profiles={profiles}
        favorite={favorites.some(
          (entry) => entry.kind === "project" && entry.id === id.data,
        )}
        workspace={workspace}
      />
    );
  } catch (error) {
    if (isCloudError(error) && error.status === 404) notFound();
    throw error;
  }
}
