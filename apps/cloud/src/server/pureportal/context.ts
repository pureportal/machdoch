import { randomUUID } from "node:crypto";
import { os } from "@orpc/server";
import {
  actorOf,
  actsAsSession,
  ApiError,
  type Actor,
  type ApiContext,
  type ErrorCode,
} from "@pureportal/api";
import * as z from "zod";
import type { CloudActor } from "../../lib/cloud-contract";
import { isCloudError } from "../cloud/access";

const CODES: Record<number, ErrorCode> = {
  400: "invalid_input",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  410: "not_found",
  412: "precondition_failed",
  413: "invalid_input",
  422: "invalid_input",
  429: "rate_limited",
  502: "unavailable",
  503: "unavailable",
};

const CONSTRAINT_CODES = new Set(["23505", "23503", "23514"]);

export const cloudErrors = os
  .$context<ApiContext>()
  .middleware(async ({ next }) => {
    try {
      return await next();
    } catch (error) {
      if (isCloudError(error) && error.code === "revision_conflict")
        throw new ApiError(
          "precondition_failed",
          "The item changed since you read it. Read it again and retry with the new ETag.",
        );
      if (isCloudError(error) && error.code === "entitlement_required")
        throw new ApiError("forbidden", error.message, { reason: error.code });
      if (isCloudError(error))
        throw new ApiError(CODES[error.status] ?? "internal", error.message);
      if (error instanceof z.ZodError)
        throw new ApiError(
          "invalid_input",
          error.issues
            .map(
              (issue) =>
                `${issue.path.join(".") || "Request"}: ${issue.message}`,
            )
            .join(" "),
          {
            errors: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        );
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        CONSTRAINT_CODES.has(String(error.code))
      )
        throw new ApiError(
          "conflict",
          "This change conflicts with existing data. Read the item again and check the selected values.",
        );
      throw error;
    }
  });

export function cloudActorOf(context: ApiContext): CloudActor {
  return cloudActorFor(actorOf(context));
}

export function cloudActorFor(actor: Actor): CloudActor {
  if (!actor.tenantId)
    throw new ApiError(
      "forbidden",
      "Choose an organization when you connect to machdoch.cloud.",
    );
  const cloudActor = { userId: actor.userId, organizationId: actor.tenantId };
  return actsAsSession(actor)
    ? cloudActor
    : { ...cloudActor, delegation: { scopes: actor.scopes } };
}

export function commandKey(context: ApiContext): string {
  return context.reqHeaders?.get("idempotency-key") ?? randomUUID();
}

export function isoTime(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

export function revisionEtag(revision: number): string {
  return `"r${revision}"`;
}

export function ifMatchRevision(context: ApiContext): number | null {
  const header = context.reqHeaders?.get("if-match");
  if (!header || header.trim() === "*") return null;
  const match = /^(?:W\/)?"r(\d+)"$/.exec(header.trim());
  if (!match)
    throw new ApiError(
      "precondition_failed",
      "If-Match must be an ETag from a previous response.",
    );
  return Number(match[1]);
}

export function expectedRevision(context: ApiContext, current: number): number {
  return ifMatchRevision(context) ?? current;
}
