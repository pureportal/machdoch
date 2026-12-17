import createClient, { type Middleware } from "openapi-fetch";
import { CloudRequestError } from "../components/cloud/api-client";
import type { operations, paths } from "./generated/schema";

type Json<Operation extends keyof operations, Status extends number = 200> =
  operations[Operation]["responses"] extends Record<
    Status,
    { content: { "application/json": infer Body } }
  >
    ? Body
    : never;

export type CloudLabel = Json<"list_labels">["items"][number];
export type IssueLabels = Json<"get_issue_labels">;
export type ConnectedApp = Json<"list_connected_apps">["items"][number];
export type ConnectionScope = ConnectedApp["scopes"][number];
export type ConnectionTrust = NonNullable<ConnectedApp["trust"]>;
export type ConnectedAppToolCall =
  Json<"list_connected_app_tool_calls">["items"][number];
export type AuthorizationRequest = Json<"get_authorization_request">;

const timeoutMs = 30_000;

const defaultIdempotencyKey: Middleware = {
  onRequest({ request }) {
    if (request.method === "POST" && !request.headers.has("idempotency-key"))
      request.headers.set("idempotency-key", crypto.randomUUID());
    return request;
  },
};

export const api = createClient<paths>({
  baseUrl: "/api/v1",
  cache: "no-store",
  fetch: (request) => {
    const deadline = AbortSignal.timeout(timeoutMs);
    return fetch(
      new Request(request, {
        signal: AbortSignal.any([request.signal, deadline]),
      }),
    ).catch((reason: unknown) => {
      if (request.signal.aborted) throw reason;
      if (deadline.aborted)
        throw new CloudRequestError(
          "The request timed out before confirmation. Try again.",
          408,
          "request_timeout",
        );
      throw new CloudRequestError(
        "Cloud did not confirm the request. Check your connection and try again.",
        0,
        "network_unavailable",
      );
    });
  },
});
api.use(defaultIdempotencyKey);

interface Problem {
  detail?: string;
  code?: string;
}

export function ifMatch(revision: number): { "If-Match": string } {
  return { "If-Match": `"r${revision}"` };
}

export function idempotencyKeys(): (body: unknown) => {
  "Idempotency-Key": string;
} {
  let previous: { serialized: string; key: string } | null = null;
  return (body) => {
    const serialized = JSON.stringify(body);
    if (previous?.serialized !== serialized)
      previous = { serialized, key: crypto.randomUUID() };
    return { "Idempotency-Key": previous.key };
  };
}

export async function call<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await request;
  if (error !== undefined || !response.ok) {
    const problem = (error ?? {}) as Problem;
    throw new CloudRequestError(
      problem.detail ?? "Request failed. Try again.",
      response.status,
      problem.code ?? "unknown",
    );
  }
  return data as T;
}

export async function callWithEtag<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<{ value: T; etag: string | null }> {
  const pending = await request;
  const value = await call(Promise.resolve(pending));
  return { value, etag: pending.response.headers.get("etag") };
}

export async function allPages<T>(
  read: (
    cursor: string | undefined,
  ) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}
