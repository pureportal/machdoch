import { REALTIME_TRANSCRIPTION_ORIGINS } from "@pureportal/ai";

const pagesWithExternalImages = new Set([
  "/cloud/connect",
  "/oauth/consent",
  "/settings/integrations",
  "/settings/integrations/add",
  "/cloud/settings/integrations",
]);

export function contentSecurityPolicy(
  pathname: string,
  analyticsSource: string | null,
): string {
  const embeddedTool = pathname.startsWith("/media-studio/");
  const instance = pathname.startsWith("/instances");
  const externalImages = embeddedTool || pagesWithExternalImages.has(pathname);
  const directives = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      instance && "blob:",
      process.env.NODE_ENV === "development" && "'unsafe-eval'",
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "connect-src": [
      "'self'",
      analyticsSource,
      ...(instance ? Object.values(REALTIME_TRANSCRIPTION_ORIGINS) : []),
    ],
    "img-src": ["'self'", "data:", "blob:", externalImages && "https:"],
    "media-src": ["'self'", ...(embeddedTool ? ["blob:", "https:"] : [])],
    "font-src": ["'self'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
    "frame-ancestors": [embeddedTool ? "'self'" : "'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.filter(Boolean).join(" ")}`)
    .join("; ");
}
