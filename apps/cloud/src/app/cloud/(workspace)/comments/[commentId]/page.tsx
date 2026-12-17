import { notFound, redirect } from "next/navigation";
import { cloudId } from "@/lib/cloud-contract";
import { isCloudError } from "@/server/cloud/access";
import { requireCloudPageSession } from "@/server/cloud/page-auth";

export default async function CommentPage({
  params,
}: {
  params: Promise<{ commentId: string }>;
}) {
  const id = cloudId.safeParse((await params).commentId);
  if (!id.success) notFound();
  const { runtime, actor } = await requireCloudPageSession();
  const issueId = await runtime.comments.get(actor, id.data).then(
    (comment) => comment.issueId,
    (error: unknown) => {
      if (isCloudError(error) && error.status === 404) notFound();
      throw error;
    },
  );
  redirect(`/cloud/issues/${issueId}`);
}
