import { notFound, redirect } from "next/navigation";
import { IssueEditor } from "@/components/cloud/issue-editor";
import { cloudId } from "@/lib/cloud-contract";
import { holderCan } from "@/lib/cloud-permissions";
import { issueIdentifierFormat } from "@/lib/reference-links";
import { isCloudError } from "@/server/cloud/access";
import {
  requireCloudPageSession,
  requireCloudWorkspace,
} from "@/server/cloud/page-auth";
import { revisionEtag } from "@/server/pureportal/context";
import { labelView } from "@/server/views/labels";

export default async function IssuePage({
  params,
}: {
  params: Promise<{ issueId: string }>;
}) {
  const reference = decodeURIComponent((await params).issueId);
  const id = cloudId.safeParse(reference);
  const { runtime, actor } = await requireCloudPageSession();
  if (!id.success) {
    if (!issueIdentifierFormat.test(reference)) notFound();
    const issue = await runtime.planning.findIssue(actor, reference);
    if (!issue) notFound();
    redirect(`/cloud/issues/${issue.id}`);
  }
  const issueId = id.data;
  const labels = async () => {
    const current = await runtime.labels.getIssue(actor, issueId);
    return {
      labels: current.labels.map((label) => labelView(runtime.origin, label)),
      etag: revisionEtag(current.revision),
    };
  };
  const gitActivity = async () => {
    const { workspace } = await requireCloudWorkspace();
    if (!holderCan(workspace.actor, "git.view"))
      return { pullRequests: [], commits: [] };
    const [pullRequests, commits] = await Promise.all([
      runtime.git.pullRequests.forIssue(actor, issueId),
      runtime.git.pullRequests.issueCommits(actor, issueId),
    ]);
    return { pullRequests, commits };
  };
  try {
    const [
      issue,
      { workspace },
      favorites,
      comments,
      history,
      relations,
      subscription,
      automations,
      attachments,
      issueLabels,
      git,
      requests,
    ] = await Promise.all([
      runtime.planning.getIssue(actor, issueId),
      requireCloudWorkspace(),
      runtime.favorites.list(actor),
      runtime.comments.list(actor, issueId, null),
      runtime.planning.history(actor, issueId),
      runtime.relations.list(actor, issueId),
      runtime.subscriptions.get(actor, issueId),
      runtime.automations.service.forIssue(actor, issueId),
      runtime.attachments.list(actor, issueId),
      labels(),
      gitActivity(),
      runtime.customerRequests.forIssue(actor, issueId),
    ]);
    return (
      <IssueEditor
        key={issue.id}
        initial={issue}
        activity={{
          comments,
          history,
          relations,
          subscription,
          attachments,
          labels: issueLabels,
          git,
          requests,
        }}
        automations={automations}
        workspace={workspace}
        favorite={favorites.some(
          (entry) => entry.kind === "issue" && entry.id === issue.id,
        )}
      />
    );
  } catch (error) {
    if (isCloudError(error) && error.status === 404) notFound();
    throw error;
  }
}
