import type { ExecutionProfile } from "@machdoch/fleet-protocol/cloud-execution";
import { IntentLink } from "./intent-link";

export function ProjectAi({
  projectId,
  profiles,
  administrator,
}: {
  projectId: string;
  profiles: ExecutionProfile[];
  administrator: boolean;
}) {
  const enabled = profiles.filter((profile) => profile.enabled);
  if (!enabled.length && !administrator) return null;
  const setup =
    enabled.find((profile) => profile.autopilot) ?? enabled[0] ?? null;
  return (
    <section className="cloud-card cloud-project-runs">
      <header className="cloud-project-section-header">
        <h2>AI</h2>
        {administrator && (
          <IntentLink href={`/cloud/settings/execution?project=${projectId}`}>
            {setup ? "Edit" : "Set up"}
          </IntentLink>
        )}
      </header>
      {setup && (
        <ul>
          <li>
            <span className="cloud-project-client">
              {new URL(setup.repository).pathname.slice(1)}
            </span>
            <span
              className="cloud-state"
              data-state={setup.autopilot ? "complete" : "backlog"}
            >
              {setup.autopilot ? "Autopilot" : "Manual merge"}
            </span>
          </li>
        </ul>
      )}
    </section>
  );
}
