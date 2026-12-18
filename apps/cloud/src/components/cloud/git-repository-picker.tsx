"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type {
  GitAvailableRepository,
  GitConnection,
} from "@/lib/cloud-git-contract";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Select } from "@/components/ui/select";
import { allPages, api, call } from "@/api/client";
import { formText } from "./api-client";

export function GitRepositoryPicker({
  connection,
  open,
  onOpenChange,
  onAdded,
}: {
  connection: GitConnection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: () => Promise<void>;
}) {
  const [available, setAvailable] = useState<GitAvailableRepository[] | null>(
    null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setAvailable(null);
    setError("");
    allPages((cursor) =>
      call(
        api.GET("/git-connections/{connectionId}/available-repositories", {
          params: {
            path: { connectionId: connection.id },
            query: { cursor, limit: 100 },
          },
          signal: abort.signal,
        }),
      ),
    )
      .then((repositories) => {
        if (!abort.signal.aborted) setAvailable(repositories);
      })
      .catch((reason: Error) => {
        if (!abort.signal.aborted) setError(reason.message);
      });
    return () => abort.abort();
  }, [open, connection.id]);
  const added = new Set(
    connection.repositories.map((repository) =>
      repository.fullName.toLowerCase(),
    ),
  );
  const options =
    available?.filter(
      (repository) => !added.has(repository.fullName.toLowerCase()),
    ) ?? [];
  const id = `${connection.id}-repository`;
  return (
    <FormDialog
      title="Add repository"
      submitLabel="Add repository"
      open={open}
      onOpenChange={onOpenChange}
      submitDisabled={!options.length}
      onSubmit={async (form) => {
        await call(
          api.POST("/git-connections/{connectionId}/repositories", {
            params: { path: { connectionId: connection.id } },
            body: { fullName: formText(form, "fullName") },
          }),
        );
        await onAdded();
      }}
    >
      {error ? (
        <p role="alert" className="cloud-error">
          {error}
        </p>
      ) : available && !options.length ? (
        <p>
          {connection.app
            ? "Every installed repository is added."
            : "No other repository is available to this token."}
        </p>
      ) : (
        <Field label="Repository" htmlFor={id}>
          <Select id={id} name="fullName" required disabled={!available}>
            {available ? (
              options.map((repository) => (
                <option key={repository.fullName} value={repository.fullName}>
                  {repository.fullName}
                </option>
              ))
            ) : (
              <option>Loading…</option>
            )}
          </Select>
        </Field>
      )}
      {connection.app && (
        <a
          className="cloud-git-token-link"
          href={connection.app.configureUrl}
          target="_blank"
          rel="noreferrer"
        >
          Choose repositories on GitHub
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      )}
    </FormDialog>
  );
}
