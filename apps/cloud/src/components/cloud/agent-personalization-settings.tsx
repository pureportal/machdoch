"use client";

import { api, call } from "@/api/client";
import type { GitRepositoryOption } from "@/lib/cloud-git-contract";
import { useAutosave } from "./use-autosave";

export function AgentPersonalizationSettings({
  repositoryIds,
  repositories,
}: {
  repositoryIds: string[];
  repositories: GitRepositoryOption[];
}) {
  const [allowed, setAllowed] = useAutosave(repositoryIds, (next) =>
    call(api.PUT("/agent-repositories", { body: { repositoryIds: next } })),
  );
  if (repositories.length === 0) return null;
  return (
    <section
      className="cloud-settings-section"
      aria-labelledby="agent-repositories-heading"
    >
      <header>
        <h2 id="agent-repositories-heading">Allowed repositories</h2>
        <span className="cloud-agent-muted">None checked allows all</span>
      </header>
      <div className="cloud-setting-options">
        {repositories.map((repository) => (
          <label key={repository.id}>
            <input
              type="checkbox"
              checked={allowed.includes(repository.id)}
              onChange={(event) =>
                setAllowed(
                  event.target.checked
                    ? [...allowed, repository.id]
                    : allowed.filter((id) => id !== repository.id),
                )
              }
            />
            {repository.fullName}
          </label>
        ))}
      </div>
    </section>
  );
}
