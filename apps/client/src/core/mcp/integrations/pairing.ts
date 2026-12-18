import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Integration } from "@pureportal/catalog";
import { openExternalUrl, type McpClientManager } from "../client.js";
import { getUserMcpConfigPath, updateUserMcpConfig } from "../config.js";
import { saveKeychainSecret } from "../keychain.js";
import { normalizeLanUrl } from "./origin.js";
import { PUREPORTAL_INTEGRATIONS, usesPairing } from "./presets.js";

const CLIENT_NAME = "Machdoch";
const NAME_LIMIT = 64;
const CLAIM_INTERVAL_MS = 1_500;
const REQUEST_TIMEOUT_MS = 10_000;

export type PairingStatus = "connected" | "denied" | "expired" | "cancelled";

export interface PairingResult {
  slug: string;
  url: string;
  status: PairingStatus;
}

interface PairingTicket {
  id: string;
  secret: string;
  approveUrl: string;
}

type ClaimAnswer =
  | { status: "pending" }
  | { status: "denied" | "expired" }
  | { status: "approved"; token: string };

type PairingAnswer =
  | Exclude<ClaimAnswer, { status: "pending" }>
  | { status: "cancelled" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const findPairingIntegration = (slug: string): Integration => {
  const integration = PUREPORTAL_INTEGRATIONS.find(
    (candidate) => candidate.app.slug === slug && usesPairing(candidate),
  );
  if (!integration) throw new Error(`${slug} does not connect by pairing.`);
  return integration;
};

const pendingPath = (slug: string): string =>
  join(dirname(getUserMcpConfigPath()), "mcp-pairing", `${slug}.json`);

const isPending = async (slug: string, id: string): Promise<boolean> => {
  try {
    const marker: unknown = JSON.parse(
      await readFile(pendingPath(slug), "utf8"),
    );
    return isRecord(marker) && marker.id === id;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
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

const requestPairing = async (
  fetchFn: typeof fetch,
  origin: string,
  integration: Integration,
  deviceName: string,
): Promise<PairingTicket> => {
  const { status, body } = await postJson(
    fetchFn,
    new URL("/api/v1/pairing-requests", origin),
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
  return { id: body.id, secret: body.secret, approveUrl: body.approveUrl };
};

const claimPairing = async (
  fetchFn: typeof fetch,
  origin: string,
  ticket: PairingTicket,
): Promise<ClaimAnswer> => {
  const { status, body } = await postJson(
    fetchFn,
    new URL(
      `/api/v1/pairing-requests/${encodeURIComponent(ticket.id)}/claim`,
      origin,
    ),
    { secret: ticket.secret },
  );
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
  origin: string,
  slug: string,
  ticket: PairingTicket,
  claimIntervalMs: number,
): Promise<PairingAnswer> => {
  for (;;) {
    if (!(await isPending(slug, ticket.id))) return { status: "cancelled" };
    const answer = await claimPairing(fetchFn, origin, ticket);
    if (answer.status !== "pending") return answer;
    await delay(claimIntervalMs);
  }
};

export const pairIntegration = async ({
  workspaceRoot,
  slug,
  url,
  manager,
  fetchFn = fetch,
  deviceName = hostname(),
  openApprovalUrl = openExternalUrl,
  claimIntervalMs = CLAIM_INTERVAL_MS,
}: {
  workspaceRoot: string;
  slug: string;
  url: string;
  manager: McpClientManager;
  fetchFn?: typeof fetch;
  deviceName?: string;
  openApprovalUrl?: (url: string) => Promise<void> | void;
  claimIntervalMs?: number;
}): Promise<PairingResult> => {
  const integration = findPairingIntegration(slug);
  const mcpUrl = normalizeLanUrl(url);
  const ticket = await requestPairing(
    fetchFn,
    mcpUrl.origin,
    integration,
    deviceName,
  );
  const marker = pendingPath(slug);
  await mkdir(dirname(marker), { recursive: true });
  await writeFile(marker, JSON.stringify({ id: ticket.id }));
  try {
    await openApprovalUrl(ticket.approveUrl);
    const answer = await waitForAnswer(
      fetchFn,
      mcpUrl.origin,
      slug,
      ticket,
      claimIntervalMs,
    );
    if (answer.status !== "approved")
      return { slug, url: mcpUrl.href, status: answer.status };
    await saveKeychainSecret(slug, answer.token);
    await updateUserMcpConfig((config) => ({
      ...config,
      servers: [
        ...(config.servers ?? []).filter((server) => server.id !== slug),
        {
          id: slug,
          preset: slug,
          enabled: true,
          transport: { type: "streamable-http", url: mcpUrl.href },
        },
      ],
    }));
    await manager.closeServer(workspaceRoot, slug);
    return { slug, url: mcpUrl.href, status: "connected" };
  } finally {
    if (await isPending(slug, ticket.id)) await rm(marker, { force: true });
  }
};

export const cancelPairing = async (
  slug: string,
): Promise<{ slug: string }> => {
  findPairingIntegration(slug);
  await rm(pendingPath(slug), { force: true });
  return { slug };
};
