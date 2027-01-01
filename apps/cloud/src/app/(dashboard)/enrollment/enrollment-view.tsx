"use client";

import { KeyRound } from "lucide-react";
import { PageHeader } from "@/components/cloud/page-header";
import { ErrorToast } from "@/components/cloud/toast";
import { ShowMore } from "@/components/show-more";
import { EnrollmentKeyForm } from "@/components/enrollment/enrollment-key-form";
import { useEnrollmentKeys } from "@/components/enrollment/use-enrollment-keys";
import { StableText } from "@/components/stable-text";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export function EnrollmentView(): React.ReactElement {
  const enrollment = useEnrollmentKeys();
  const { grants, loading, loadError, revoking, pending, reload, revoke } =
    enrollment;
  return (
    <section>
      <ErrorToast message={grants.length ? loadError : null} />
      <PageHeader title="Enrollment" />
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Enrollment key</CardTitle>
          </CardHeader>
          <CardContent>
            <EnrollmentKeyForm enrollment={enrollment} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle>Unused keys</CardTitle>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || pending || revoking !== null}
              onClick={() => void reload()}
            >
              <StableText
                value={loadError ? "Retry" : "Refresh"}
                options={["Refresh", "Retry"]}
              />
            </Button>
          </CardHeader>
          <CardContent className="grid gap-3">
            {grants.length === 0 ? (
              <div
                role="status"
                className={cn(
                  "flex items-center gap-3 rounded-lg bg-muted/40 p-4 text-sm",
                  loadError ? "text-destructive" : "text-muted-foreground",
                )}
              >
                <KeyRound className="size-4" aria-hidden="true" />
                {loadError || (loading ? "Loading keys…" : "No unused keys.")}
              </div>
            ) : (
              grants.map((item) => (
                <div
                  key={item.grantId}
                  className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-xl border p-4"
                >
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-medium">
                      Expires {formatTime(item.expiresAt)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Created {formatTime(item.createdAt)}
                    </p>
                    <ShowMore>
                      <p className="break-all font-mono text-xs text-muted-foreground">
                        {item.grantId}
                      </p>
                    </ShowMore>
                  </div>
                  <Button
                    variant="outline"
                    disabled={revoking !== null || pending}
                    aria-label={`Revoke key ${item.grantId}`}
                    onClick={() => void revoke(item.grantId)}
                  >
                    <StableText
                      value={revoking === item.grantId ? "Revoking…" : "Revoke"}
                      options={["Revoke", "Revoking…"]}
                    />
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
