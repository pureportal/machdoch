const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);
const DISCOVERY_TIMEOUT_MS = 10_000;

export const normalizeIntegrationOrigin = (input: string): string => {
  const trimmed = input.trim();
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  if (!URL.canParse(candidate)) throw new Error(`${input} is not a domain.`);
  const url = new URL(candidate);
  const secure =
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  if (!secure)
    throw new Error("Use an https:// address, or http:// on this computer.");
  if (url.username || url.password || url.search || url.hash)
    throw new Error("Enter only the domain.");
  if (url.pathname !== "/") throw new Error("Enter only the domain.");
  return url.origin;
};

export const resolveIntegrationMcpUrl = async (
  origin: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> => {
  const metadataUrl = new URL(
    "/.well-known/oauth-protected-resource/mcp",
    origin,
  );
  const response = await fetchFn(metadataUrl, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
  });
  if (!response.ok)
    throw new Error(
      `${new URL(origin).host} does not offer an MCP server (HTTP ${response.status}).`,
    );
  const metadata: unknown = await response.json();
  const resource =
    typeof metadata === "object" &&
    metadata !== null &&
    "resource" in metadata &&
    typeof metadata.resource === "string" &&
    URL.canParse(metadata.resource)
      ? new URL(metadata.resource)
      : undefined;
  if (!resource || resource.origin !== origin)
    throw new Error(
      `${new URL(origin).host} returned invalid protected resource metadata.`,
    );
  return resource.href;
};
