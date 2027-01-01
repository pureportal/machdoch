"use client";

import { Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  allPages,
  api,
  call,
  type CloudLabel,
  type SlaPolicy,
} from "@/api/client";
import { teamLabels } from "./team-labels";
import { slaDuration, slaPriorities } from "@/lib/issue-sla";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { LoadPanel } from "@/components/load-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formReference, formText } from "./api-client";
import { priorityNames } from "./issue-properties";
import { useToast } from "./toast";

function policyScope(policy: SlaPolicy) {
  return (
    [policy.priority && priorityNames[policy.priority], policy.labelName]
      .filter(Boolean)
      .join(" · ") || "All issues"
  );
}

interface SlaTeam {
  id: string;
  name: string;
}

type Editing =
  | { team: SlaTeam; policy: SlaPolicy; labels: null }
  | { team: SlaTeam; policy: null; labels: CloudLabel[] };

export function SlaSettings({
  teams,
  writable,
}: {
  teams: readonly SlaTeam[];
  writable: boolean;
}) {
  const [policies, setPolicies] = useState<SlaPolicy[] | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const toast = useToast();
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const result = await allPages((cursor) =>
      call(
        api.GET("/sla-policies", {
          params: { query: { cursor, limit: 100 } },
          signal,
        }),
      ),
    );
    if (!signal?.aborted) setPolicies(result);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void refresh(controller.signal).catch((reason: Error) => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [refresh, attempt]);
  async function remove(policy: SlaPolicy) {
    try {
      await call(
        api.DELETE("/sla-policies/{policyId}", {
          params: { path: { policyId: policy.id } },
        }),
      );
      await refresh();
    } catch (reason) {
      toast((reason as Error).message, "error");
    }
  }
  async function create(team: SlaTeam) {
    try {
      const labels = await teamLabels(team.id);
      setEditing({
        team,
        policy: null,
        labels: labels.filter((label) => !label.archived),
      });
    } catch (reason) {
      toast((reason as Error).message, "error");
    }
  }
  if (!policies)
    return (
      <LoadPanel
        label="Loading SLAs…"
        error={error}
        onRetry={() => setAttempt(attempt + 1)}
      />
    );
  return (
    <div className="cloud-settings">
      {teams.map((team) => {
        const teamPolicies = policies.filter(
          (policy) => policy.teamId === team.id,
        );
        return (
          <section
            key={team.id}
            className="cloud-settings-section"
            aria-label={team.name}
          >
            <header>
              <h2>{team.name}</h2>
              {writable && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void create(team)}
                >
                  <Plus />
                  Add
                </Button>
              )}
            </header>
            {teamPolicies.length === 0 ? (
              <p className="cloud-settings-empty">No SLAs</p>
            ) : (
              <ul className="cloud-sla-list">
                {teamPolicies.map((policy) => (
                  <li key={policy.id}>
                    {writable ? (
                      <button
                        type="button"
                        aria-label={`Edit SLA ${policyScope(policy)}`}
                        onClick={() =>
                          setEditing({ team, policy, labels: null })
                        }
                      >
                        <span>{policyScope(policy)}</span>
                        <strong>{slaDuration(policy.hours)}</strong>
                      </button>
                    ) : (
                      <span>
                        <span>{policyScope(policy)}</span>
                        <strong>{slaDuration(policy.hours)}</strong>
                      </span>
                    )}
                    {writable && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete SLA ${policyScope(policy)}`}
                        onClick={() => void remove(policy)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title={
          editing?.policy
            ? `${editing.team.name} · ${policyScope(editing.policy)}`
            : `New SLA · ${editing?.team.name ?? ""}`
        }
        submitLabel={editing?.policy ? "Save" : "Create"}
        onSubmit={async (form) => {
          if (!editing) return;
          const hours = Number(formText(form, "hours"));
          if (editing.policy)
            await call(
              api.PATCH("/sla-policies/{policyId}", {
                params: { path: { policyId: editing.policy.id } },
                body: { hours },
              }),
            );
          else {
            const priority = formReference(form, "priority");
            await call(
              api.POST("/sla-policies", {
                body: {
                  teamId: editing.team.id,
                  priority:
                    slaPriorities.find((value) => value === priority) ?? null,
                  labelId: formReference(form, "labelId"),
                  hours,
                },
              }),
            );
          }
          await refresh();
        }}
      >
        <div className="cloud-form-grid cloud-form-grid-3">
          {editing?.labels && (
            <>
              <Field label="Priority" htmlFor="sla-priority">
                <Select name="priority" id="sla-priority">
                  <option value="">Any</option>
                  {slaPriorities.map((priority) => (
                    <option key={priority} value={priority}>
                      {priorityNames[priority]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Label" htmlFor="sla-label">
                <Select name="labelId" id="sla-label">
                  <option value="">Any</option>
                  {editing.labels.map((label) => (
                    <option key={label.id} value={label.id}>
                      {label.title}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field label="Hours" htmlFor="sla-hours">
            <Input
              name="hours"
              id="sla-hours"
              type="number"
              min={1}
              max={8760}
              required
              defaultValue={editing?.policy?.hours ?? 24}
            />
          </Field>
        </div>
      </FormDialog>
    </div>
  );
}
