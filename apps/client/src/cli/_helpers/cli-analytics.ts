import { operationFeature } from "@machdoch/analytics/catalog";
import { hostedAnalytics, HOSTED_ORIGIN } from "@machdoch/analytics/hosted";
import { AnalyticsClient } from "@pureportal/analytics/client";
import { getProductVersion } from "../../helpers/product-version.js";

export async function trackCliCommand<T>(
  command: string,
  action: () => Promise<T>,
): Promise<T> {
  const operation = `cli.${command}`;
  const feature = operationFeature(operation);
  if (!feature || process.env.MACHDOCH_ANALYTICS !== "on") return action();
  const version = getProductVersion();
  const client = new AnalyticsClient(hostedAnalytics, {
    origin: HOSTED_ORIGIN,
    headers: { "User-Agent": `Machdoch/${version} (${process.platform})` },
  });
  const started = performance.now();
  const recordOutcome = (name: string): void =>
    client.event(name, {
      feature,
      operation,
      version,
      duration_ms: Math.round(performance.now() - started),
    });
  client.page(`/cli/${command}`);
  try {
    const result = await action();
    recordOutcome("Operation completed");
    return result;
  } catch (error) {
    recordOutcome("Operation failed");
    throw error;
  } finally {
    await client.flush();
  }
}
