"use client";

import { AppearanceOptions } from "@machdoch/product-ui/appearance-options";
import { useBrowserAppearance } from "@machdoch/product-ui/use-browser-appearance";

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
      {appearance.error ? (
        <p role="alert" className="cloud-error">
          {appearance.error}
        </p>
      ) : null}
    </section>
  );
}
