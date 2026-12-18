import type { McpOAuthConfig } from "../types.js";

const REVOCATION_TIMEOUT_MS = 10_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const revocationEndpoint = (auth: McpOAuthConfig): string => {
  const metadata = isRecord(auth.discoveryState)
    ? auth.discoveryState.authorizationServerMetadata
    : undefined;
  const endpoint = isRecord(metadata)
    ? metadata.revocation_endpoint
    : undefined;
  if (typeof endpoint !== "string" || !URL.canParse(endpoint))
    throw new Error("The server does not offer token revocation.");
  return endpoint;
};

const clientId = (auth: McpOAuthConfig): string => {
  const id = auth.clientId ?? auth.clientInformation?.client_id;
  if (typeof id !== "string") throw new Error("The client ID is unknown.");
  return id;
};

export const revokeOAuthGrant = async (
  auth: McpOAuthConfig,
  fetchFn: typeof fetch,
): Promise<void> => {
  const [token, hint] = auth.refreshToken
    ? [auth.refreshToken, "refresh_token"]
    : [auth.accessToken, "access_token"];
  if (!token) return;
  const response = await fetchFn(revocationEndpoint(auth), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      token,
      token_type_hint: hint,
      client_id: clientId(auth),
    }),
    redirect: "error",
    signal: AbortSignal.timeout(REVOCATION_TIMEOUT_MS),
  });
  if (!response.ok)
    throw new Error(`Revocation failed with HTTP ${response.status}.`);
};

export const revokeAccessToken = async (
  origin: string,
  token: string,
  fetchFn: typeof fetch,
): Promise<void> => {
  const response = await fetchFn(
    new URL("/api/v1/access-tokens/current", origin),
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(REVOCATION_TIMEOUT_MS),
    },
  );
  if (response.status !== 204 && response.status !== 401)
    throw new Error(`Revocation failed with HTTP ${response.status}.`);
};
