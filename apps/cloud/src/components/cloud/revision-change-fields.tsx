"use client";

import type { RevisionChange } from "@machdoch/fleet-protocol/cloud-execution";
import { Field } from "@/components/field";
import { Input } from "@/components/ui/input";

export function RevisionChangeFields({
  change,
  onChange,
}: {
  change: RevisionChange;
  onChange: (change: RevisionChange) => void;
}) {
  return (
    <div className="cloud-loop-fields">
      <Field label="Reason for change" htmlFor="revision-change-reason">
        <Input
          id="revision-change-reason"
          maxLength={1000}
          value={change.reason}
          onChange={(event) =>
            onChange({ ...change, reason: event.target.value })
          }
        />
      </Field>
      <Field label="Expected effect" htmlFor="revision-change-effect">
        <Input
          id="revision-change-effect"
          maxLength={1000}
          value={change.expectedEffect}
          onChange={(event) =>
            onChange({ ...change, expectedEffect: event.target.value })
          }
        />
      </Field>
    </div>
  );
}
