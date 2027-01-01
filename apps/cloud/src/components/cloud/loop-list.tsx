"use client";

import { ChevronDown, Plus, Repeat, Sparkles, Zap } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type {
  AutomationInput,
  AutomationWebhook,
} from "@/lib/cloud-automation-contract";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { CloudLoopSummary } from "@/lib/cloud-loop-contract";
import { holderCan } from "@/lib/cloud-permissions";
import type {
  IssueFilterCondition,
  IssueFilterField,
} from "@/lib/issue-filter-model";
import { placementLabels } from "@/lib/loop-capabilities";
import {
  formatLoopCost,
  groupLoopsByTeam,
  loopFilterFields,
  loopSuccessRate,
  type LoopScope,
} from "@/lib/loop-list";
import { triggerLabel } from "./automation-display";
import { AutomationEditor } from "./automation-editor";
import { AutomationGallery } from "./automation-gallery";
import { AutomationWebhookDialog } from "./automation-webhook-dialog";
import { IntentLink } from "./intent-link";
import {
  IssueFilterButton,
  IssueFilterChips,
  useFilterTreeState,
} from "./issue-filters";
import { filterFieldDefinitions } from "./issue-filter-fields";
import { LoopTemplateDialog } from "./loop-template-dialog";
import { PageHeader } from "./page-header";
import { RelativeTime } from "./relative-time";
import { ScheduleEditor } from "./schedule-editor";
import { SearchField } from "./search-field";
import { Timestamp } from "./timestamp";
import { ErrorToast } from "./toast";
import { UpgradeLink } from "./upgrade-link";
import { useAutomationOptions } from "./use-automation-options";
import { ViewTabs } from "./view-tabs";

const ownerTabs: { id: LoopScope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "mine", label: "Mine" },
];
const loopFields: ReadonlySet<IssueFilterField> = new Set(loopFilterFields);

function LoopRow({ loop }: { loop: CloudLoopSummary }) {
  const rate = loopSuccessRate(loop);
  return (
    <tr>
      <th scope="row">
        <IntentLink href={`/cloud/automations/${loop.id}`} data-list-item="">
          {loop.name}
        </IntentLink>
        {loop.description && <span>{loop.description}</span>}
      </th>
      <td>
        {loop.killed ? (
          <span className="cloud-task-state" data-state="failed">
            Killed
          </span>
        ) : (
          !loop.enabled && (
            <span className="cloud-task-state" data-state="paused">
              Disabled
            </span>
          )
        )}
      </td>
      <td>
        {loop.kind === "schedule" ? "Schedule" : triggerLabel(loop.trigger)}
      </td>
      <td>{placementLabels[loop.executor.placement]}</td>
      <td>{loop.ownerName}</td>
      <td>{loop.runs}</td>
      <td>{rate === null ? "" : `${rate}%`}</td>
      <td>{formatLoopCost(loop.costCents)}</td>
      <td>
        {loop.lastRunAt && <RelativeTime value={loop.lastRunAt} compact />}
      </td>
      <td>
        {loop.nextRunAt && loop.enabled && !loop.killed && (
          <Timestamp value={loop.nextRunAt} />
        )}
      </td>
    </tr>
  );
}

export function LoopList({
  workspace,
  initial,
}: {
  workspace: CloudWorkspace;
  initial: CloudLoopSummary[];
}) {
  const router = useRouter();
  const options = useAutomationOptions(workspace);
  const [scope, setScope] = useState<LoopScope>("all");
  const [search, setSearch] = useState("");
  const [conditions, setConditions] = useState<IssueFilterCondition[]>([]);
  const [galleryTeam, setGalleryTeam] = useState<string | null>(null);
  const [templateTeam, setTemplateTeam] = useState<string | null>(null);
  const [draft, setDraft] = useState<AutomationInput | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [created, setCreated] = useState<{
    id: string;
    webhook: AutomationWebhook;
  } | null>(null);
  const canWrite =
    holderCan(workspace.actor, "automations.edit") &&
    workspace.teams.length > 0;
  const included = workspace.plan.features.includes("loops");
  const firstTeam = workspace.teams[0]?.id ?? "";
  const definitions = filterFieldDefinitions(
    workspace,
    options.labels,
    null,
  ).filter((definition) => loopFields.has(definition.field));
  const filterState = useFilterTreeState(
    { conditions, groups: [] },
    (tree) => setConditions(tree.conditions),
    definitions,
  );
  const filtered =
    Boolean(search.trim() || conditions.length) || scope === "mine";
  const groups = useMemo(
    () =>
      groupLoopsByTeam(initial, workspace.teams, {
        scope,
        userId: workspace.actor.id,
        search,
        conditions,
        now: new Date(),
      }).filter((group) => group.loops.length),
    [initial, workspace.teams, workspace.actor.id, scope, search, conditions],
  );
  const filterButton = (
    <IssueFilterButton
      fields={filterState.fields}
      selected={filterState.selected}
      onToggle={filterState.toggle}
    />
  );

  return (
    <>
      <PageHeader title="Automations">
        {canWrite && !included && <UpgradeLink actor={workspace.actor} />}
        {canWrite && included && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button data-create="">
                <Plus />
                New
                <ChevronDown />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="cloud-menu cloud-menu-list"
                align="end"
                sideOffset={4}
              >
                <DropdownMenu.Item
                  className="cloud-menu-item"
                  onSelect={() => setGalleryTeam(firstTeam)}
                >
                  <Zap size={14} aria-hidden="true" />
                  Automation
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="cloud-menu-item"
                  onSelect={() => setScheduling(true)}
                >
                  <Repeat size={14} aria-hidden="true" />
                  Schedule
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="cloud-menu-item"
                  onSelect={() => setTemplateTeam(firstTeam)}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  From template
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </PageHeader>
      <ErrorToast message={options.error} />
      <div className="cloud-toolbar">
        <ViewTabs
          label="Owner"
          tabs={ownerTabs}
          current={scope}
          onSelect={setScope}
        />
        <div className="cloud-toolbar-end">
          <SearchField
            label="Search automations"
            value={search}
            onChange={setSearch}
          />
          {filterButton}
        </div>
      </div>
      {conditions.length > 0 && (
        <IssueFilterChips
          state={filterState}
          definitions={definitions}
          workspace={workspace}
          onClear={() => setConditions([])}
        />
      )}
      {!groups.length ? (
        <div className="cloud-empty">
          <Repeat aria-hidden="true" />
          <p>{filtered ? "No matching automations." : "No automations yet."}</p>
        </div>
      ) : (
        <div className="cloud-table-scroll">
          <table className="cloud-pipeline-table cloud-loop-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">
                  <span className="sr-only">State</span>
                </th>
                <th scope="col">Trigger</th>
                <th scope="col">Runs on</th>
                <th scope="col">Owner</th>
                <th scope="col">Runs</th>
                <th scope="col">Success</th>
                <th scope="col">Cost</th>
                <th scope="col">Last run</th>
                <th scope="col">Next run</th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.team.id} aria-label={group.path}>
                <tr className="cloud-loop-team-row">
                  <th scope="colgroup" colSpan={10}>
                    <div>
                      <span>{group.path}</span>
                      {canWrite && included && (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`New automation in ${group.team.name}`}
                          onClick={() => setGalleryTeam(group.team.id)}
                        >
                          <Plus />
                        </Button>
                      )}
                    </div>
                  </th>
                </tr>
                {group.loops.map((loop) => (
                  <LoopRow key={loop.id} loop={loop} />
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <Dialog
        open={galleryTeam !== null}
        onOpenChange={(open) => !open && setGalleryTeam(null)}
      >
        <DialogContent size="xl" aria-describedby={undefined}>
          <DialogTitle>New automation</DialogTitle>
          {galleryTeam !== null && (
            <AutomationGallery
              workspace={workspace}
              options={options}
              teamId={galleryTeam}
              onTeamChange={setGalleryTeam}
              onChoose={(next) => {
                setGalleryTeam(null);
                setDraft(next);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      {draft && (
        <AutomationEditor
          workspace={workspace}
          options={options}
          initial={draft}
          onClose={() => setDraft(null)}
          onSaved={async (secret) => {
            if (secret.webhook)
              setCreated({ id: secret.id, webhook: secret.webhook });
            else router.push(`/cloud/automations/${secret.id}`);
          }}
        />
      )}
      {created && (
        <AutomationWebhookDialog
          webhook={created.webhook}
          onClose={() => {
            setCreated(null);
            router.push(`/cloud/automations/${created.id}`);
          }}
        />
      )}
      {scheduling && (
        <ScheduleEditor
          workspace={workspace}
          onClose={() => setScheduling(false)}
          onSaved={async () => router.refresh()}
        />
      )}
      {templateTeam !== null && (
        <LoopTemplateDialog
          workspace={workspace}
          options={options}
          initialTeamId={templateTeam}
          onClose={() => setTemplateTeam(null)}
          onInstalled={(loop) => router.push(`/cloud/automations/${loop.id}`)}
        />
      )}
    </>
  );
}
