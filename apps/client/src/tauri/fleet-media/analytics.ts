import { startAnalytics, type AnalyticsConfig } from "@pureportal/analytics";

async function measureEmbeddedTool(): Promise<void> {
  const response = await fetch("/analytics.json");
  if (!response.ok)
    throw new Error(`The configuration request returned ${response.status}.`);
  const config = (await response.json()) as AnalyticsConfig | null;
  if (config) startAnalytics(config, { name: document.title, notice: false });
}

measureEmbeddedTool().catch((error: unknown) =>
  console.error("Analytics could not start.", error),
);
