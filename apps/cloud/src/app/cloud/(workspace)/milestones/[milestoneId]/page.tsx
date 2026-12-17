import { notFound, redirect } from "next/navigation";
import { cloudId } from "@/lib/cloud-contract";
import { isCloudError } from "@/server/cloud/access";
import { requireCloudPageSession } from "@/server/cloud/page-auth";

export default async function MilestonePage({
  params,
}: {
  params: Promise<{ milestoneId: string }>;
}) {
  const id = cloudId.safeParse((await params).milestoneId);
  if (!id.success) notFound();
  const { runtime, actor } = await requireCloudPageSession();
  const projectId = await runtime.milestones.get(actor, id.data).then(
    (milestone) => milestone.projectId,
    (error: unknown) => {
      if (isCloudError(error) && error.status === 404) notFound();
      throw error;
    },
  );
  redirect(`/cloud/projects/${projectId}`);
}
