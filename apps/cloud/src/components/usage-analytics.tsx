"use client";

import type { AnalyticsConfig } from "@pureportal/analytics";
import { Analytics, useAnalytics } from "@pureportal/analytics/react";
import { createAuthClient, type AuthConfig } from "@pureportal/auth-react";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";

const pagesWithoutNotice =
  /^\/(?:login|open|oauth|cloud\/(?:setup|sign-in|security|connect))(?:\/|$)/;

const routes = [
  "/instances/:instance",
  "/instances/:instance/:view",
  "/cloud/automations/:automation",
  "/cloud/chat/:chat",
  "/cloud/comments/:comment",
  "/cloud/cycles/:cycle",
  "/cloud/cycles/:cycle/plan",
  "/cloud/documents/:document",
  "/cloud/initiatives/:initiative",
  "/cloud/issues/:issue",
  "/cloud/loops/:loop",
  "/cloud/milestones/:milestone",
  "/cloud/poker-rounds/:round",
  "/cloud/project-updates/:update",
  "/cloud/projects/:project",
  "/cloud/pull-requests/reference/:owner/:repository/:number",
  "/cloud/pull-requests/:pull-request",
  "/cloud/releases/pipelines/:pipeline",
  "/cloud/releases/pipelines/:pipeline/:release",
  "/cloud/releases/:release",
  "/cloud/settings/teams/:team",
  "/cloud/settings/teams/:team/:tab",
  "/cloud/tasks/:task",
  "/cloud/teams/:team",
  "/cloud/views/:view",
];

const AnalyticsConfigContext = createContext<AnalyticsConfig | null>(null);

export function useAnalyticsConfig(): AnalyticsConfig | null {
  return useContext(AnalyticsConfigContext);
}

function useOperatorLegal(enabled: boolean): AuthConfig["legal"] {
  const [legal, setLegal] = useState<AuthConfig["legal"]>(null);
  useEffect(() => {
    if (!enabled) return;
    void createAuthClient()
      .config()
      .then((config) => setLegal(config.legal))
      .catch((error: unknown) =>
        console.error("The operator's details could not be loaded.", error),
      );
  }, [enabled]);
  return legal;
}

export function UsageAnalytics({
  config,
  children,
}: {
  config: AnalyticsConfig | null;
  children: React.ReactNode;
}): React.ReactElement {
  const pathname = usePathname();
  const legal = useOperatorLegal(config !== null);
  return (
    <AnalyticsConfigContext value={config}>
      <Analytics
        config={config}
        name={legal?.operator ?? "machdoch.cloud"}
        locale="en"
        privacyUrl={legal?.privacy}
        notice={!pagesWithoutNotice.test(pathname)}
        routes={routes}
      />
      {children}
    </AnalyticsConfigContext>
  );
}

export function PrivacyPreferences(): React.ReactElement | null {
  return useAnalytics().available ? (
    <section className="cloud-settings-section">
      <h2>Usage measurement</h2>
      <button type="button" data-analytics-settings>
        Change
      </button>
    </section>
  ) : null;
}
