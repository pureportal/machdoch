import createClient, { type Middleware } from "openapi-fetch";
import { CloudRequestError } from "../components/cloud/api-client";
import type { operations, paths } from "./generated/schema";
import { confirmStepUp, stepUpMethods } from "./step-up";

type Json<Operation extends keyof operations, Status extends number = 200> =
  operations[Operation]["responses"] extends Record<
    Status,
    { content: { "application/json": infer Body } }
  >
    ? Body
    : never;

export type PersonalSettingsUpdate = NonNullable<
  operations["update_my_settings"]["requestBody"]
>["content"]["application/json"];
export type IssueSummary = Json<"search_issues">["items"][number];
export type IssueHistoryEntry = Json<"list_issue_history">["items"][number];
export type CloudLabel = Json<"list_labels">["items"][number];
export type Project = Json<"get_project">;
export type Milestone = Json<"get_milestone">;
export type ProjectUpdate = Json<"get_project_update">;
export type ProjectStatus = Json<"list_project_statuses">["items"][number];
export type IssueLabels = Json<"get_issue_labels">;
export type PokerRound = Json<"get_poker_round">;
export type SlaPolicy = Json<"list_sla_policies">["items"][number];
export type PulseJob = Json<"list_pulse_jobs">["items"][number];
export type Customer = Json<"list_customers">["items"][number];
export type CustomerRequest = Json<"list_customer_requests">["items"][number];
export type EmailSettings = Json<"get_email_settings">;
export type AiActivityPage = Json<"list_ai_activity">;
export type AiActivityEntry = AiActivityPage["items"][number];
export type MimoriiSettings = Json<"get_mimorii_settings">;
export type ScheduleOccurrence =
  Json<"list_schedule_occurrences">["items"][number];
export type RecurrencePreview = Json<"preview_recurrence">;
export type ConnectedApp = Json<"list_connected_apps">["items"][number];
export type ConnectionScope = ConnectedApp["scopes"][number];
export type ConnectionTrust = NonNullable<ConnectedApp["trust"]>;
export type ConnectedAppToolCall =
  Json<"list_connected_app_tool_calls">["items"][number];
export type AuthorizationRequest = Json<"get_authorization_request">;
export type EventType = Json<"list_event_types">["items"][number];
export type WebhookSubscription =
  Json<"list_webhook_subscriptions">["items"][number];
export type WebhookDelivery = Json<"list_webhook_deliveries">["items"][number];

const timeoutMs = 30_000;

const unconfirmedKeys = new Map<string, string>();
const requestFingerprints = new WeakMap<Request, string>();

const idempotencyKeys: Middleware = {
  async onRequest({ request }) {
    if (
      request.method === "GET" ||
      request.method === "HEAD" ||
      request.headers.has("idempotency-key")
    )
      return request;
    const fingerprint = `${request.method} ${request.url}\n${await request.clone().text()}`;
    const key = unconfirmedKeys.get(fingerprint) ?? crypto.randomUUID();
    unconfirmedKeys.set(fingerprint, key);
    requestFingerprints.set(request, fingerprint);
    request.headers.set("idempotency-key", key);
    return request;
  },
  onResponse({ request, response }) {
    const fingerprint = requestFingerprints.get(request);
    if (fingerprint && response.status < 500)
      unconfirmedKeys.delete(fingerprint);
    return response;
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
const retriedRequests = new WeakMap<Request, Request>();

const stepUp: Middleware = {
  onRequest({ request }) {
    if (request.method !== "GET" && request.method !== "HEAD")
      retriedRequests.set(request, request.clone());
    return request;
  },
  async onResponse({ request, response }) {
    if (response.status !== 403) return response;
    const retry = retriedRequests.get(request);
    const methods = stepUpMethods(
      403,
      await response
        .clone()
        .json()
        .catch(() => null),
    );
    if (!retry || methods === undefined) return response;
    if (!(await confirmStepUp(methods)))
      throw new CloudRequestError(
        "Verify it’s you to save this change.",
        403,
        "step_up_required",
      );
    return fetch(retry);
  },
};

api.use(idempotencyKeys, stepUp);

interface Problem {
  detail?: string;
  code?: string;
}

export function ifMatch(revision: number): { "If-Match": string } {
  return { "If-Match": `"r${revision}"` };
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
