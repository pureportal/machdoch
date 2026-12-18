import {
  normalizeIntegrationOrigin,
  normalizeLanUrl,
} from "../../../core/mcp/integrations/origin.js";
import {
  PUREPORTAL_INTEGRATIONS,
  usesPairing,
} from "../../../core/mcp/integrations/presets.js";

export interface IntegrationRequest {
  slug: string;
  origin: string | null;
}

const lanOrigin = (input: string): string => {
  const url = normalizeLanUrl(input);
  if (url.pathname !== "/") throw new Error("Enter only the address.");
  return url.origin;
};

export const parseIntegrationDeepLink = (
  link: string,
): IntegrationRequest | null => {
  if (!URL.canParse(link)) return null;
  const url = new URL(link);
  if (
    url.protocol !== "machdoch:" ||
    url.hostname !== "integrations" ||
    url.pathname !== "/add"
  )
    return null;
  const integration = PUREPORTAL_INTEGRATIONS.find(
    (candidate) => candidate.app.slug === url.searchParams.get("integration"),
  );
  if (!integration) return null;
  const slug = integration.app.slug;
  const origin = url.searchParams.get("url");
  if (origin === null)
    return usesPairing(integration) ? null : { slug, origin: null };
  try {
    return {
      slug,
      origin: usesPairing(integration)
        ? lanOrigin(origin)
        : normalizeIntegrationOrigin(origin),
    };
  } catch {
    return null;
  }
};
