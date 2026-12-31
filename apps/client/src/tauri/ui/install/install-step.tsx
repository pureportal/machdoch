import { useEffect, useState, type JSX } from "react";
import { ComponentsDialog } from "./components-dialog";
import { installApi } from "./install-api";
import { useInstallSnapshot } from "./install-store";

export function InstallStep({
  blocked,
}: {
  blocked: boolean;
}): JSX.Element | null {
  const { overview } = useInstallSnapshot();
  const [state, setState] = useState<"pending" | "open" | "closed">("pending");

  useEffect(() => {
    if (state === "pending" && overview) {
      setState(overview.setupDone ? "closed" : "open");
    }
  }, [overview, state]);

  if (state !== "open" || blocked) return null;

  const close = () => {
    setState("closed");
    void installApi
      .finishSetup()
      .catch((error: unknown) =>
        console.error("Failed to save the install step", error),
      );
  };

  return <ComponentsDialog firstRun onClose={close} />;
}
