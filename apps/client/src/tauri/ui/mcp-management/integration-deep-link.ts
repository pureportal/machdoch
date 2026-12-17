import { normalizeIntegrationOrigin } from "../../../core/mcp/integrations/origin.js";
import { PUREPORTAL_INTEGRATIONS } from "../../../core/mcp/integrations/presets.js";

export interface IntegrationRequest {
  slug: string;
  origin: string | null;
}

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
  const slug = url.searchParams.get("integration");
  if (
    !PUREPORTAL_INTEGRATIONS.some(
      (integration) => integration.app.slug === slug,
    )
  )
    return null;
  const origin = url.searchParams.get("url");
  if (origin === null) return { slug: slug!, origin: null };
  try {
    return { slug: slug!, origin: normalizeIntegrationOrigin(origin) };
  } catch {
    return null;
  }
};
