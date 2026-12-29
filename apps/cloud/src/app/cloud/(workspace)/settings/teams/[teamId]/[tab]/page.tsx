import { notFound } from "next/navigation";
import { LabelManager } from "@/components/cloud/label-manager";
import { PersonAvatar } from "@/components/cloud/person-avatar";
import { EstimateScaleEditor } from "@/components/cloud/scale-editor";
import {
  SettingsActions,
  SettingsPage,
} from "@/components/cloud/settings-page";
import { TeamEditor } from "@/components/cloud/team-editor";
import { ViewTabs } from "@/components/cloud/view-tabs";
import { WorkflowEditor } from "@/components/cloud/workflow-editor";
import type {
  CloudMember,
  CloudTeam,
  CloudWorkspace,
} from "@/lib/cloud-contract";
import {
  teamSettingsAccess,
  teamSettingsHref,
  teamSettingsTabs,
} from "@/lib/settings-navigation";
import { requireCloudWorkspace } from "@/server/cloud/page-auth";

export default async function TeamSettingsPage({
  params,
}: {
  params: Promise<{ teamId: string; tab: string }>;
}) {
  const { teamId, tab } = await params;
  const active = teamSettingsTabs.find((entry) => entry.id === tab);
  const { runtime, actor, workspace } = await requireCloudWorkspace();
  const team = workspace.teams.find((entry) => entry.id === teamId);
  if (!active || !team) notFound();
  const writable = teamSettingsAccess(workspace.actor) === "edit";
  return (
    <SettingsPage title={team.name}>
      {writable && (
        <SettingsActions>
          <TeamEditor team={team} workspace={workspace} />
        </SettingsActions>
      )}
      <div className="cloud-toolbar">
        <ViewTabs
          label={team.name}
          current={active.id}
          tabs={teamSettingsTabs.map((entry) => ({
            id: entry.id,
            label: entry.label,
            href: teamSettingsHref(team.id, entry.id),
          }))}
        />
      </div>
      <div className="cloud-settings">
        {active.id === "workflow" && (
          <TeamWorkflow team={team} workspace={workspace} writable={writable} />
        )}
        {active.id === "estimates" && (
          <TeamEstimates team={team} writable={writable} />
        )}
        {active.id === "members" && (
          <TeamMembers
            members={workspace.members}
            memberIds={(await runtime.teamHomes.get(actor, team.id)).memberIds}
          />
        )}
      </div>
    </SettingsPage>
  );
}

function TeamWorkflow({
  team,
  workspace,
  writable,
}: {
  team: CloudTeam;
  workspace: CloudWorkspace;
  writable: boolean;
}) {
  const statuses = workspace.workflows
    .find((entry) => entry.teamId === team.id)
    ?.statuses.filter((status) => !status.archived);
  return (
    <>
      <section className="cloud-settings-section">
        <header>
          <h2>Statuses</h2>
          {writable && <WorkflowEditor teamId={team.id} />}
        </header>
        <ul className="cloud-member-list">
          {statuses?.map((status) => (
            <li key={status.id}>
              <div>
                <strong>{status.name}</strong>
              </div>
              <span className="cloud-status-category">{status.category}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="cloud-settings-section">
        <header>
          <h2>Labels</h2>
          <LabelManager
            teamId={team.id}
            teamName={team.name}
            writable={writable}
          />
        </header>
      </section>
    </>
  );
}

function TeamEstimates({
  team,
  writable,
}: {
  team: CloudTeam;
  writable: boolean;
}) {
  return (
    <section className="cloud-settings-section">
      <header>
        <h2>Scale</h2>
        {writable && <EstimateScaleEditor team={team} />}
      </header>
      <ul className="cloud-member-list">
        {team.estimateScale.map((card) => (
          <li key={card.label}>
            <div>
              <strong>{card.label}</strong>
            </div>
            <span>{card.points ?? ""}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TeamMembers({
  members,
  memberIds,
}: {
  members: CloudMember[];
  memberIds: string[];
}) {
  const teamMembers = members.filter((member) => memberIds.includes(member.id));
  return (
    <section className="cloud-settings-section" aria-label="Members">
      {!teamMembers.length && (
        <p className="cloud-settings-empty">No members yet.</p>
      )}
      <ul className="cloud-member-list">
        {teamMembers.map((member) => (
          <li key={member.id}>
            <PersonAvatar name={member.name} />
            <div>
              <strong>{member.name}</strong>
            </div>
            <span>{member.roleName}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
