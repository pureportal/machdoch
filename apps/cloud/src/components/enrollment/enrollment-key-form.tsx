import { KeyRound } from "lucide-react";
import { CopyField } from "@/components/copy-field";
import { FormMessage } from "@/components/form-message";
import { StableText } from "@/components/stable-text";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import type { useEnrollmentKeys } from "./use-enrollment-keys";

const createFirst = "Create enrollment key";
const createAnother = "Create another key";

export function EnrollmentKeyForm({
  enrollment,
}: {
  enrollment: ReturnType<typeof useEnrollmentKeys>;
}): React.ReactElement {
  const { grant, error, pending, revoking, create } = enrollment;
  return (
    <div className="grid gap-5">
      <div className="fleet-form-actions">
        <Button
          variant={grant ? "outline" : "default"}
          className={grant ? undefined : "border border-primary"}
          disabled={pending || revoking !== null}
          onClick={() => void create()}
        >
          <KeyRound />
          <StableText
            value={pending ? "Creating…" : grant ? createAnother : createFirst}
            options={[createFirst, createAnother, "Creating…"]}
          />
        </Button>
        <FormMessage>{error}</FormMessage>
      </div>
      {grant ? (
        <>
          <CopyField label="Cloud URL" value={grant.managerUrl} />
          <CopyField
            label="Enrollment key"
            value={grant.enrollmentKey}
            monospace
          />
          <div className="grid gap-1 text-xs text-muted-foreground">
            <p>Expires {formatTime(grant.expiresAt)}.</p>
            <p>Copy the key before leaving. It is shown only once.</p>
          </div>
        </>
      ) : null}
    </div>
  );
}
