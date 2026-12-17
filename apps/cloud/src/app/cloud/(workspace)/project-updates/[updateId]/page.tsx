import { notFound, redirect } from "next/navigation";
import { cloudId } from "@/lib/cloud-contract";
import { isCloudError } from "@/server/cloud/access";
import { requireCloudPageSession } from "@/server/cloud/page-auth";

export default async function ProjectUpdatePage({
  params,
}: {
  params: Promise<{ updateId: string }>;
}) {
  const id = cloudId.safeParse((await params).updateId);
  if (!id.success) notFound();
  const { runtime, actor } = await requireCloudPageSession();
  const projectId = await runtime.projectUpdates.get(actor, id.data).then(
    (update) => update.projectId,
    (error: unknown) => {
      if (isCloudError(error) && error.status === 404) notFound();
      throw error;
    },
  );
  redirect(`/cloud/projects/${projectId}`);
}
