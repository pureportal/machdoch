import { isTauri } from "@tauri-apps/api/core";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { useEffect, useRef } from "react";
import {
  parseIntegrationDeepLink,
  type IntegrationRequest,
} from "./integration-deep-link";

export const useIntegrationDeepLinks = (
  onRequest: (request: IntegrationRequest) => void,
): void => {
  const onRequestRef = useRef(onRequest);
  onRequestRef.current = onRequest;

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const handle = (urls: string[] | null): void => {
      const request = (urls ?? [])
        .map(parseIntegrationDeepLink)
        .filter((candidate) => candidate !== null)
        .at(-1);
      if (request && !disposed) onRequestRef.current(request);
    };
    void getCurrent().then(handle);
    void onOpenUrl(handle).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
};
