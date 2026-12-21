const SECRET_NAMES =
  "access_token|refresh_token|id_token|token|client_secret|secret|password|api_key|apikey|code|signature";

const REDACTIONS: [RegExp, string][] = [
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1***@"],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, "$1 ***"],
  [new RegExp(`\\b(${SECRET_NAMES})=[^&\\s"']+`, "gi"), "$1=***"],
  [new RegExp(`("(?:${SECRET_NAMES})"\\s*:\\s*")[^"]*"`, "gi"), '$1***"'],
];

function redacted(text: string): string {
  return REDACTIONS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    text,
  );
}

export function loggedError(error: unknown): string {
  if (!(error instanceof Error)) return "Unknown error";
  const cause =
    error.cause instanceof Error ? ` (cause: ${error.cause.message})` : "";
  return redacted(`${error.name}: ${error.message}${cause}`);
}
