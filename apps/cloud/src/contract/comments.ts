import { cursorQuery, entity, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { issueId, untrustedText } from "./shared";

const TAG = "Comments";
const AREA = "issues";

const commentId = id.describe("Comment ID. Find comments with list_comments.");
const body = z.string().trim().min(1).max(20_000).describe("Markdown text.");

export const comment = entity({
  issueId: id,
  authorId: id,
  author: z.string(),
  body: untrustedText(20_000),
  revision: z.number().int().positive(),
  deleted: z.boolean(),
});

export const commentsContract = {
  list: operation({
    method: "GET",
    path: "/issues/{issueId}/comments",
    operationId: "list_comments",
    summary: "List an issue's comments",
    description:
      "Lists the comments on an issue, newest first. Deleted comments keep their place with an empty body.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    synonyms: ["discussion", "replies", "conversation"],
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(comment)),
  get: operation({
    method: "GET",
    path: "/comments/{commentId}",
    operationId: "get_comment",
    summary: "Get a comment",
    description: "Returns one comment with the issue it belongs to.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ commentId }))
    .output(comment),
  create: operation({
    method: "POST",
    path: "/issues/{issueId}/comments",
    operationId: "create_comment",
    summary: "Comment on an issue",
    description:
      "Adds a comment to an issue and notifies its subscribers. A comment that mentions @agent also starts an agent chat with the rest of the comment as the prompt; agentError says why that chat could not start.",
    tag: TAG,
    area: AREA,
    mcp: "tool",
    successStatus: 201,
    synonyms: ["reply", "add comment", "discuss"],
  })
    .input(z.object({ issueId, body }))
    .output(
      comment.extend({
        agentError: z
          .string()
          .nullable()
          .describe(
            "Why the @agent mention did not start an agent chat. Null when it started or there is no mention.",
          ),
      }),
    ),
  update: operation({
    method: "PATCH",
    path: "/comments/{commentId}",
    operationId: "update_comment",
    summary: "Edit a comment",
    description:
      "Replaces the text of a comment. Only its author can edit it, and not while the issue is archived.",
    tag: TAG,
    area: AREA,
    synonyms: ["change comment"],
  })
    .input(z.object({ commentId, body }))
    .output(comment),
  delete: operation({
    method: "DELETE",
    path: "/comments/{commentId}",
    operationId: "delete_comment",
    summary: "Delete a comment",
    description:
      "Deletes a comment. Authors can delete their own comments and team managers can delete any comment. The comment keeps its place in the discussion with an empty body.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    synonyms: ["remove comment"],
  })
    .input(z.object({ commentId }))
    .output(z.void()),
};
