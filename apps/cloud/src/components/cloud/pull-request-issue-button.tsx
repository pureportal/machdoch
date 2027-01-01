"use client";

import { CirclePlus } from "lucide-react";
import { useState } from "react";
import { api, call } from "@/api/client";
import { Button } from "@/components/ui/button";
import { useToast } from "./toast";

export function PullRequestIssueButton({
  pullRequestId,
  onCreated,
}: {
  pullRequestId: string;
  onCreated: () => void;
}) {
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      aria-busy={creating}
      disabled={creating}
      onClick={() => {
        setCreating(true);
        void call(
          api.POST("/pull-requests/{pullRequestId}/issues", {
            params: { path: { pullRequestId } },
          }),
        )
          .then(onCreated)
          .catch((reason: Error) => toast(reason.message, "error"))
          .finally(() => setCreating(false));
      }}
    >
      <CirclePlus />
      Create issue
    </Button>
  );
}
