"use client";

import { AppearanceOptions } from "@machdoch/product-ui/appearance-options";
import { useBrowserAppearance } from "@machdoch/product-ui/use-browser-appearance";
import { ErrorToast } from "@/components/cloud/toast";

export function FleetAppearance(): null {
  useBrowserAppearance();
  return null;
}

export function AppearancePreferences(): React.ReactElement {
  const appearance = useBrowserAppearance();
  return (
    <section className="cloud-settings-section" aria-label="Appearance">
      <AppearanceOptions
        settings={appearance.settings}
        onChange={appearance.save}
      />
      <ErrorToast message={appearance.error} />
    </section>
  );
}
