import { hostedAnalytics, HOSTED_ORIGIN } from "@machdoch/analytics/hosted";
import { track } from "@pureportal/analytics";
import { Analytics, useAnalytics } from "@pureportal/analytics/react";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, type JSX } from "react";
import { PRIVACY_POLICY_URL } from "../privacy-policy";

declare const __MACHDOCH_DEVELOPMENT__: boolean;
declare const __MACHDOCH_VERSION__: string;

const config =
  isTauri() && !__MACHDOCH_DEVELOPMENT__ && !import.meta.env.DEV
    ? hostedAnalytics
    : null;

export const UsageAnalytics = ({ page }: { page: string }): JSX.Element => {
  const { granted } = useAnalytics();
  useEffect(() => {
    if (granted) track("App started", { version: __MACHDOCH_VERSION__ });
  }, [granted]);
  return (
    <Analytics
      config={config}
      name="Machdoch"
      locale="en"
      privacyUrl={PRIVACY_POLICY_URL}
      origin={HOSTED_ORIGIN}
      page={page}
    />
  );
};
