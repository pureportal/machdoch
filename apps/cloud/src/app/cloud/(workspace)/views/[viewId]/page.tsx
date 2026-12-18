import { notFound, redirect } from "next/navigation";
import { cloudId } from "@/lib/cloud-contract";
import { savedViewHref } from "@/lib/cloud-view-contract";
import { isCloudError } from "@/server/cloud/access";
import { requireCloudPageSession } from "@/server/cloud/page-auth";

export default async function SavedViewPage({
  params,
}: {
  params: Promise<{ viewId: string }>;
}) {
  const id = cloudId.safeParse((await params).viewId);
  if (!id.success) notFound();
  const { runtime, actor } = await requireCloudPageSession();
  const view = await runtime.views
    .get(actor, id.data)
    .catch((error: unknown) => {
      if (isCloudError(error) && error.status === 404) notFound();
      throw error;
    });
  redirect(savedViewHref(view));
}
