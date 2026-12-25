import { setAnalyticsConsent } from "@pureportal/analytics";
import { useAnalytics } from "@pureportal/analytics/react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import type { JSX } from "react";
import { PRIVACY_POLICY_URL } from "../../../privacy-policy";
import { openExternalUrl } from "../../../runtime";
import { SettingsToggle } from "./settings-toggle";
import { SettingPanel, SettingsCard } from "./shared";

export const PrivacySettingsPanel = (): JSX.Element => {
  const { available, granted } = useAnalytics();
  return (
    <SettingsCard title="Privacy">
      {available ? (
        <SettingPanel
          label="Share usage and errors"
          detail="A random ID stays on this device for six months. Turning this off deletes your visits."
        >
          <SettingsToggle
            label="Share usage and errors"
            checked={granted}
            onCheckedChange={setAnalyticsConsent}
          />
        </SettingPanel>
      ) : null}
      <SettingPanel label="Privacy policy">
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            void openExternalUrl(PRIVACY_POLICY_URL).catch((error: unknown) =>
              console.error("The privacy policy could not be opened.", error),
            )
          }
        >
          Open
        </Button>
      </SettingPanel>
    </SettingsCard>
  );
};
