import type { Dispatch, SetStateAction } from "react";
import type { MediaErrorDetail } from "../../../core/media/contracts.js";
import { normalizeMediaError } from "./media-runtime";

const FAILURES_BEFORE_NOTICE = 3;

export interface MediaRefreshErrors {
  succeed: (operation: string) => void;
  fail: (operation: string, error: unknown) => void;
  reset: () => void;
}

export const createMediaRefreshErrors = (
  setError: Dispatch<SetStateAction<MediaErrorDetail | null>>,
): MediaRefreshErrors => {
  const failures = new Map<string, { count: number; diagnostic: string }>();
  const notices = new Map<string, MediaErrorDetail>();
  return {
    succeed(operation) {
      if (!failures.delete(operation)) return;
      const failing = new Set(
        [...failures.values()].map(({ diagnostic }) => diagnostic),
      );
      for (const [diagnostic, notice] of notices) {
        if (failing.has(diagnostic)) continue;
        notices.delete(diagnostic);
        setError((current) => (current === notice ? null : current));
      }
    },
    fail(operation, error) {
      const notice = normalizeMediaError(error, operation);
      const diagnostic = notice.technicalDiagnostic;
      const count = (failures.get(operation)?.count ?? 0) + 1;
      failures.set(operation, { count, diagnostic });
      if (count < FAILURES_BEFORE_NOTICE || notices.has(diagnostic)) return;
      notices.set(diagnostic, notice);
      setError(notice);
    },
    reset() {
      failures.clear();
      notices.clear();
    },
  };
};
