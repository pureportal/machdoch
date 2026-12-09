import { CloudError } from "./access";
import type { CloudRuntime } from "./runtime";

export function requireCloudOrigin(
  runtime: CloudRuntime,
  request: Request,
): void {
  if (
    request.headers.get("origin") !== runtime.origin ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new CloudError(
      403,
      "invalid_origin",
      "Open this page from your organization's cloud address.",
    );
}
