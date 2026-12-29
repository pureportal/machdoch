import { trackOperation } from "@machdoch/analytics/events";
import { fleetOperation } from "@machdoch/analytics/catalog";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const operation = fleetOperation(path, init.method?.toUpperCase() ?? "GET");
  return trackOperation(operation ?? "", () => request<T>(path, init));
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const method = init.method?.toUpperCase() ?? "GET";
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...init, headers, cache: "no-store" });
  return readBody<T>(response);
}

export interface RevalidatedResource<T> {
  etag: string | null;
  body: T;
}

export async function apiRevalidated<T>(
  path: string,
  cached: RevalidatedResource<T> | null,
  init: RequestInit = {},
): Promise<RevalidatedResource<T>> {
  const operation = fleetOperation(path, "GET");
  return trackOperation(operation ?? "", async () => {
    const headers = new Headers(init.headers);
    if (cached?.etag) headers.set("If-None-Match", cached.etag);
    const response = await fetch(path, { ...init, headers, cache: "no-store" });
    if (response.status === 304 && cached) return cached;
    return {
      etag: response.headers.get("ETag"),
      body: await readBody<T>(response),
    };
  });
}

async function readBody<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!response.ok) {
    const error = new ApiError(
      body?.error ?? `Request failed (${response.status}).`,
      response.status,
    );
    if (
      response.status === 401 &&
      typeof window !== "undefined" &&
      window.location.pathname !== "/cloud/login"
    ) {
      window.location.replace("/cloud/login");
    }
    throw error;
  }
  return body as T;
}

export function jsonBody(value: unknown): string {
  return JSON.stringify(value);
}
