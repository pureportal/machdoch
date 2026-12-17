import type { CloudComment } from "../../lib/cloud-comment-contract";
import { entityLinks } from "../pureportal/entities";

export function commentView(origin: string, comment: CloudComment) {
  return {
    ...comment,
    ...entityLinks(origin, "comment", comment.id),
    title: `Comment by ${comment.author}`,
  };
}
