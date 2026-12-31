import { useState, type ComponentProps, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  installApi,
  pendingInstall,
  type InstallComponent,
} from "./install-api";
import type { RunInstallCommand } from "./install-store";
import { LicenseDialog } from "./license-dialog";

export function InstallButton({
  ids,
  components,
  run,
  onStarted,
  ...buttonProps
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
  ids: string[];
  components: readonly InstallComponent[];
  run: RunInstallCommand;
  onStarted?: () => void;
}): JSX.Element {
  const [unaccepted, setUnaccepted] = useState<InstallComponent[]>([]);
  const [first, ...others] = unaccepted;

  const install = (acceptedLicenses: string[]) =>
    run(async () => {
      const next = await installApi.start(ids, acceptedLicenses);
      onStarted?.();
      return next;
    });

  const request = () => {
    const licensed = pendingInstall(ids, components).filter(
      (component) => component.licenseRequiresAcceptance,
    );
    if (licensed.length > 0) setUnaccepted(licensed);
    else install([]);
  };

  return (
    <>
      <Button {...buttonProps} onClick={request} />
      {first ? (
        <LicenseDialog
          components={[first, ...others]}
          onAccept={() => {
            setUnaccepted([]);
            install(unaccepted.map((component) => component.id));
          }}
          onClose={() => setUnaccepted([])}
        />
      ) : null}
    </>
  );
}
