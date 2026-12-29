import { CalendarRange, LockKeyhole, Settings2, Users } from "lucide-react";
import type {
  CloudCycle,
  CloudTeam,
  CloudWorkspace,
} from "@/lib/cloud-contract";
import { teamSettingsHref } from "@/lib/settings-navigation";
import { Button } from "@/components/ui/button";
import { CycleDates } from "./cycle-dates";
import { IntentLink } from "./intent-link";

export function TeamDirectory({
  teams,
  workspace,
}: {
  teams: CloudTeam[];
  workspace: CloudWorkspace;
}) {
  return (
    <div className="cloud-team-directory">
      {teams.map((team) => (
        <section
          className="cloud-card cloud-team-card"
          key={team.id}
          id={`planning-${team.id}`}
        >
          <header>
            <span className="cloud-team-key" aria-hidden="true">
              {team.key}
            </span>
            <h2>
              <IntentLink href={`/cloud/teams/${team.id}`} data-list-item="">
                {team.name}
              </IntentLink>
            </h2>
            {team.visibility === "private" && (
              <span className="cloud-directory-team">
                <LockKeyhole size={12} aria-hidden="true" />
                Private
              </span>
            )}
            <Button asChild variant="ghost" size="icon">
              <IntentLink
                href={teamSettingsHref(team.id, "workflow")}
                aria-label={`${team.name} settings`}
                title="Settings"
              >
                <Settings2 />
              </IntentLink>
            </Button>
          </header>
          <dl className="cloud-team-stats">
            <div>
              <dt>Projects</dt>
              <dd>
                {
                  workspace.projects.filter(
                    (project) => project.teamId === team.id,
                  ).length
                }
              </dd>
            </div>
            <div>
              <dt>Active cycles</dt>
              <dd>
                {
                  workspace.cycles.filter(
                    (cycle) =>
                      cycle.teamId === team.id && cycle.status === "active",
                  ).length
                }
              </dd>
            </div>
            <div>
              <dt>Planned cycles</dt>
              <dd>
                {
                  workspace.cycles.filter(
                    (cycle) =>
                      cycle.teamId === team.id && cycle.status === "planned",
                  ).length
                }
              </dd>
            </div>
          </dl>
        </section>
      ))}
    </div>
  );
}

export function CycleDirectory({
  cycles,
  teams,
}: {
  cycles: CloudCycle[];
  teams: CloudTeam[];
}) {
  return (
    <div className="cloud-cycle-directory">
      {(["active", "planned", "closed"] as const).map((status) => {
        const entries = cycles
          .filter((cycle) => cycle.status === status)
          .sort((a, b) =>
            status === "closed"
              ? b.startsOn.localeCompare(a.startsOn)
              : a.startsOn.localeCompare(b.startsOn),
          );
        return (
          entries.length > 0 && (
            <section key={status} aria-label={`${status} cycles`}>
              <h2 className="cloud-cycle-group-heading">
                <span className="cloud-cycle-status" data-status={status}>
                  {status}
                </span>
                <span className="cloud-count">{entries.length}</span>
              </h2>
              <div className="cloud-cycle-timeline">
                {entries.map((cycle) => (
                  <article
                    className="cloud-cycle-entry"
                    key={cycle.id}
                    id={`planning-${cycle.id}`}
                    data-status={status}
                  >
                    <div className="cloud-cycle-calendar" aria-hidden="true">
                      <span>
                        {new Date(
                          `${cycle.startsOn}T12:00:00Z`,
                        ).toLocaleDateString("en", {
                          month: "short",
                          timeZone: "UTC",
                        })}
                      </span>
                      <strong>{Number(cycle.startsOn.slice(-2))}</strong>
                    </div>
                    <div className="cloud-cycle-entry-body">
                      <h3>
                        <IntentLink
                          href={`/cloud/cycles/${cycle.id}`}
                          data-list-item=""
                        >
                          {cycle.name}
                        </IntentLink>
                      </h3>
                      <span className="cloud-directory-team">
                        <CalendarRange size={14} aria-hidden="true" />
                        <CycleDates cycle={cycle} />
                      </span>
                      <span className="cloud-directory-team">
                        <Users size={14} aria-hidden="true" />
                        {teams.find((team) => team.id === cycle.teamId)?.name}
                      </span>
                    </div>
                    {cycle.capacity !== null && (
                      <dl className="cloud-cycle-entry-capacity">
                        <dt>Capacity</dt>
                        <dd>
                          {cycle.capacity}
                          <span> points</span>
                        </dd>
                      </dl>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )
        );
      })}
    </div>
  );
}
