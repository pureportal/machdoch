const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);
const PRIVATE_IPV4 =
  /^(?:(?:10|127)\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/u;
const PRIVATE_IPV6 = /^\[(?:::1\]|f[cd][0-9a-f]{0,2}:|fe[89ab][0-9a-f]?:)/iu;
const DISCOVERY_TIMEOUT_MS = 10_000;

const onLocalNetwork = (hostname: string): boolean =>
  hostname === "localhost" ||
  hostname.endsWith(".local") ||
  PRIVATE_IPV4.test(hostname) ||
  PRIVATE_IPV6.test(hostname);

export const normalizeLanUrl = (input: string): URL => {
  if (!URL.canParse(input)) throw new Error(`${input} is not an address.`);
  const url = new URL(input);
  const secure =
    url.protocol === "https:" ||
    (url.protocol === "http:" && onLocalNetwork(url.hostname));
  if (!secure)
    throw new Error("Use https://, or http:// on the local network.");
  if (url.username || url.password || url.search || url.hash)
    throw new Error(`${input} is not a server address.`);
  return url;
};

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
