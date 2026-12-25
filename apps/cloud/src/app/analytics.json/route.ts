import { readAnalyticsConfig } from "@pureportal/analytics/config";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(readAnalyticsConfig(process.env));
}
