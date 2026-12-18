import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { attachmentSources } from "../lib/cloud-attachment-contract";
import { cloudId } from "../lib/cloud-contract";
import { issueId, UNTRUSTED } from "./shared";

const TAG = "Attachments";
const AREA = "issues";

const count = z.number().int();

const attachment = z.object({
  id,
  issueId: id.nullable(),
  name: z.string().describe(UNTRUSTED),
  mime: z.string(),
  kind: z.enum(["image", "video", "document", "file"]),
  byteLength: count,
  width: count.nullable(),
  height: count.nullable(),
  source: z.enum(attachmentSources),
  createdBy: z.object({ id, name: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
  url: z.string().describe("Download path, relative to the app origin."),
});

export const attachmentsContract = {
  list: operation({
    method: "GET",
    path: "/issues/{issueId}/attachments",
    operationId: "list_issue_attachments",
    summary: "List an issue's attachments",
    description: "Lists the files attached to an issue, oldest first.",
    tag: TAG,
    area: AREA,
    synonyms: ["files", "screenshots"],
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(attachment)),
  createUploadLink: operation({
    method: "POST",
    path: "/issues/{issueId}/attachment-links",
    operationId: "create_attachment_upload_link",
    summary: "Create an upload link",
    description:
      "Returns a link that attaches files POSTed to it to the issue until it expires.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId }))
    .output(z.object({ url: z.string(), expiresAt: z.iso.datetime() })),
  remove: operation({
    method: "DELETE",
    path: "/attachments/{attachmentId}",
    operationId: "delete_attachment",
    summary: "Delete an attachment",
    description: "Deletes a file. Links to it in issues and comments break.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
  })
    .input(
      z.object({
        attachmentId: cloudId.describe(
          "Attachment ID. Find attachments with list_issue_attachments.",
        ),
      }),
    )
    .output(z.void()),
};
