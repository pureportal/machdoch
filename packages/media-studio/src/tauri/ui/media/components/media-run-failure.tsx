import type { JSX } from "react";
import type { MediaRunDetail } from "../../../../core/media/contracts.js";
import { MediaErrorTechnicalDetails } from "./media-error-notice";

export const MediaRunFailure = ({
  run,
}: {
  run: MediaRunDetail;
}): JSX.Element | null => {
  const { failure, error } = run;
  if (!failure && !error) return null;
  return (
    <section
      aria-label="Run failure"
      className="mt-2 text-sm leading-5 text-rose-200"
    >
      {failure?.code === "QUALITY_GATE_FAILED" ? (
        <details>
          <summary className="cursor-pointer">Quality check details</summary>
          <p className="mt-2">{failure.message}</p>
        </details>
      ) : (
        <>
          <p>{failure?.message ?? error}</p>
          {failure ? <MediaErrorTechnicalDetails error={failure} /> : null}
        </>
      )}
    </section>
  );
};
