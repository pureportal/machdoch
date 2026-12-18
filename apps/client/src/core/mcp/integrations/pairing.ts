import { hostname } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import type { Integration } from "@pureportal/catalog";
import { openExternalUrl, type McpClientManager } from "../client.js";
import { updateUserMcpConfig } from "../config.js";
import {
  deleteKeychainSecret,
  readKeychainSecret,
  saveKeychainSecret,
} from "../keychain.js";
import { normalizeLanUrl } from "./origin.js";
import { PUREPORTAL_INTEGRATIONS, usesPairing } from "./presets.js";

const CLIENT_NAME = "Machdoch";
const NAME_LIMIT = 64;
const CLAIM_INTERVAL_MS = 1_500;
const REQUEST_TIMEOUT_MS = 10_000;

export type PairingStatus = "connected" | "denied" | "expired";

export interface PairingTicket {
  slug: string;
  url: string;
  id: string;
}

export interface PairingResult {
  slug: string;
  url: string;
  status: PairingStatus;
}

type PairingAnswer =
  | { status: "denied" | "expired" }
  | { status: "approved"; token: string };

type ClaimAnswer = PairingAnswer | { status: "pending" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const findPairingIntegration = (slug: string): Integration => {
  const integration = PUREPORTAL_INTEGRATIONS.find(
    (candidate) => candidate.app.slug === slug && usesPairing(candidate),
  );
  if (!integration) throw new Error(`${slug} does not connect by pairing.`);
  return integration;
};

const postJson = async (
  fetchFn: typeof fetch,
  url: URL,
  body: Record<string, string>,
): Promise<{ status: number; body: unknown }> => {
  const response = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = response.headers
    .get("content-type")
    ?.match(/^application\/(?:problem\+)?json\b/u);
  return {
    status: response.status,
    body: json ? ((await response.json()) as unknown) : null,
  };
};

const problemText = (body: unknown, fallback: string): string =>
  isRecord(body) && typeof body.detail === "string" ? body.detail : fallback;

const ticketUrl = (ticket: PairingTicket, action: "claim" | "cancel"): URL =>
  new URL(
    `/api/v1/pairing-requests/${encodeURIComponent(ticket.id)}/${action}`,
    ticket.url,
  );

const withdraw = async (
  fetchFn: typeof fetch,
  ticket: PairingTicket,
  secret: string,
): Promise<void> => {
  const { status, body } = await postJson(
    fetchFn,
    ticketUrl(ticket, "cancel"),
    { secret },
  );
  if (status !== 204)
    throw new Error(
      problemText(body, `Cancelling failed with HTTP ${status}.`),
    );
};

const pendingAccount = (slug: string): string => `${slug}-pairing`;

const readPendingSecret = async (
  ticket: PairingTicket,
): Promise<string | null> => {
  const stored = await readKeychainSecret(pendingAccount(ticket.slug));
  if (!stored) return null;
  const pending: unknown = JSON.parse(stored);
  return isRecord(pending) &&
    pending.id === ticket.id &&
    typeof pending.secret === "string"
    ? pending.secret
    : null;
};

export const parsePairingTicket = (
  slug: string,
  text: string,
): PairingTicket => {
  findPairingIntegration(slug);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("The pairing ticket is not JSON.");
  }
  if (
    !isRecord(value) ||
    value.slug !== slug ||
    typeof value.url !== "string" ||
    typeof value.id !== "string"
  )
    throw new Error(`This is not a pairing ticket for ${slug}.`);
  return { slug, url: normalizeLanUrl(value.url).href, id: value.id };
};

export const requestPairing = async ({
  slug,
  url,
  fetchFn = fetch,
  deviceName = hostname(),
  openApprovalUrl = openExternalUrl,
}: {
  slug: string;
  url: string;
  fetchFn?: typeof fetch;
  deviceName?: string;
  openApprovalUrl?: (url: string) => Promise<void> | void;
}): Promise<PairingTicket> => {
  const integration = findPairingIntegration(slug);
  const mcpUrl = normalizeLanUrl(url);
  const { status, body } = await postJson(
    fetchFn,
    new URL("/api/v1/pairing-requests", mcpUrl.origin),
    {
      deviceName: deviceName.slice(0, NAME_LIMIT),
      clientName: CLIENT_NAME,
      access: integration.scopes.includes("mcp:write") ? "write" : "read",
    },
  );
  if (status !== 201)
    throw new Error(
      problemText(
        body,
        `${integration.app.name} refused the pairing request (HTTP ${status}).`,
      ),
    );
  if (
    !isRecord(body) ||
    typeof body.id !== "string" ||
    typeof body.secret !== "string" ||
    typeof body.approveUrl !== "string"
  )
    throw new Error(
      `${integration.app.name} answered the pairing request without a ticket.`,
    );
  const ticket = { slug, url: mcpUrl.href, id: body.id };
  try {
    await saveKeychainSecret(
      pendingAccount(slug),
      JSON.stringify({ id: body.id, secret: body.secret }),
    );
    await openApprovalUrl(body.approveUrl);
  } catch (error) {
    await withdraw(fetchFn, ticket, body.secret);
    await deleteKeychainSecret(pendingAccount(slug));
    throw error;
  }
  return ticket;
};

const claimPairing = async (
  fetchFn: typeof fetch,
  ticket: PairingTicket,
  secret: string,
): Promise<ClaimAnswer> => {
  const { status, body } = await postJson(fetchFn, ticketUrl(ticket, "claim"), {
    secret,
  });
  if (status !== 200 || !isRecord(body))
    throw new Error(problemText(body, `Pairing failed with HTTP ${status}.`));
  if (body.status === "approved" && typeof body.token === "string")
    return { status: "approved", token: body.token };
  if (
    body.status === "pending" ||
    body.status === "denied" ||
    body.status === "expired"
  )
    return { status: body.status };
  throw new Error("The pairing answer has an unknown status.");
};

const waitForAnswer = async (
  fetchFn: typeof fetch,
  ticket: PairingTicket,
  secret: string,
  claimIntervalMs: number,
): Promise<PairingAnswer> => {
  try {
    for (;;) {
      const answer = await claimPairing(fetchFn, ticket, secret);
      if (answer.status !== "pending") return answer;
      await delay(claimIntervalMs);
    }
  } finally {
    await deleteKeychainSecret(pendingAccount(ticket.slug));
  }
};

export const waitForPairing = async ({
  workspaceRoot,
  ticket,
  manager,
  fetchFn = fetch,
  claimIntervalMs = CLAIM_INTERVAL_MS,
}: {
  workspaceRoot: string;
  ticket: PairingTicket;
  manager: McpClientManager;
  fetchFn?: typeof fetch;
  claimIntervalMs?: number;
}): Promise<PairingResult> => {
  const secret = await readPendingSecret(ticket);
  if (!secret) return { slug: ticket.slug, url: ticket.url, status: "expired" };
  const answer = await waitForAnswer(fetchFn, ticket, secret, claimIntervalMs);
  if (answer.status !== "approved")
    return { slug: ticket.slug, url: ticket.url, status: answer.status };
  await saveKeychainSecret(ticket.slug, answer.token);
  await updateUserMcpConfig((config) => ({
    ...config,
    servers: [
      ...(config.servers ?? []).filter((server) => server.id !== ticket.slug),
      {
        id: ticket.slug,
        preset: ticket.slug,
        enabled: true,
        transport: { type: "streamable-http", url: ticket.url },
      },
    ],
  }));
  await manager.closeServer(workspaceRoot, ticket.slug);
  return { slug: ticket.slug, url: ticket.url, status: "connected" };
};

export const cancelPairing = async ({
  ticket,
  fetchFn = fetch,
}: {
  ticket: PairingTicket;
  fetchFn?: typeof fetch;
}): Promise<{ slug: string }> => {
  const secret = await readPendingSecret(ticket);
  if (!secret) return { slug: ticket.slug };
  await withdraw(fetchFn, ticket, secret);
  await deleteKeychainSecret(pendingAccount(ticket.slug));
  return { slug: ticket.slug };
};
