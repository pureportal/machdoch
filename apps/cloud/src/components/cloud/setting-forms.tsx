"use client";

import { useState } from "react";
import {
  projectUpdateCadences,
  type ProjectUpdateCadence,
} from "@/lib/cloud-contract";
import type { SettingScope } from "@/lib/cloud-settings-contract";
import {
  loopHarnesses,
  loopPlacements,
  type LoopHarness,
  type LoopPlacement,
} from "@/lib/cloud-loop-contract";
import { harnessLabels, placementLabels } from "@/lib/loop-capabilities";
import { projectUpdateCadenceLabels } from "@/lib/project-status";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { api, call, type PersonalSettingsUpdate } from "@/api/client";
import { Switch } from "@/components/ui/switch";
import { MarkdownTextarea } from "./markdown-textarea";
import { SettingRow } from "./setting-row";
import { agentModelValue, parseAgentModelValue } from "./use-agent-models";
import { useToast } from "./toast";
import { useAutosave } from "./use-autosave";

interface AgentInstructionsTarget {
  scope: SettingScope;
  teamId?: string;
}

function savePersonal(body: PersonalSettingsUpdate) {
  return call(api.PATCH("/personal-settings", { body }));
}

function saveAgentInstructions(
  { scope, teamId }: AgentInstructionsTarget,
  agentInstructions: string,
) {
  const body = { agentInstructions };
  if (scope === "user") return savePersonal(body);
  if (scope === "organization")
    return call(api.PATCH("/organization-settings", { body }));
  return call(
    api.PATCH("/teams/{teamId}/settings", {
      params: { path: { teamId: teamId! } },
      body,
    }),
  );
}

export function ReviewPreferences({
  diffLayout,
  showWhitespace,
}: {
  diffLayout: "unified" | "split";
  showWhitespace: boolean;
}) {
  const [layout, setLayout] = useAutosave(diffLayout, (reviewDiffLayout) =>
    savePersonal({ reviewDiffLayout }),
  );
  const [whitespace, setWhitespace] = useAutosave(
    showWhitespace,
    (reviewShowWhitespace) => savePersonal({ reviewShowWhitespace }),
  );
  return (
    <section className="cloud-settings-section" aria-label="Code review">
      <div className="cloud-setting-rows">
        <SettingRow label="Diff layout" htmlFor="setting-diff-layout">
          <Select
            id="setting-diff-layout"
            value={layout}
            onChange={(event) =>
              setLayout(event.target.value as typeof diffLayout)
            }
          >
            <option value="unified">Unified</option>
            <option value="split">Split</option>
          </Select>
        </SettingRow>
        <SettingRow
          label="Show whitespace changes"
          htmlFor="setting-show-whitespace"
        >
          <Switch
            id="setting-show-whitespace"
            checked={whitespace}
            onClick={() => setWhitespace(!whitespace)}
          />
        </SettingRow>
      </div>
    </section>
  );
}

export function AgentInstructionsSetting({
  label,
  scope,
  teamId,
  initial,
  writable,
}: AgentInstructionsTarget & {
  label: string;
  initial: string;
  writable: boolean;
}) {
  const toast = useToast();
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [pending, setPending] = useState(false);
  const id = `agent-instructions-${scope}-${teamId ?? "all"}`;
  async function save() {
    setPending(true);
    try {
      await saveAgentInstructions({ scope, teamId }, text);
      setSaved(text);
    } catch (reason) {
      toast((reason as Error).message, "error");
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      className="cloud-settings-section"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field label={label} htmlFor={id}>
        <MarkdownTextarea
          id={id}
          value={text}
          readOnly={!writable}
          maxLength={20000}
          rows={5}
          onChange={(event) => setText(event.target.value)}
        />
      </Field>
      {writable && (
        <Button type="submit" disabled={pending || text === saved}>
          Save
        </Button>
      )}
    </form>
  );
}

export function AgentDefaultsSetting({
  providers,
  model: initialModel,
  harness: initialHarness,
  placement: initialPlacement,
}: {
  providers: { id: string; name: string; models: string[] }[];
  model: { providerId: string; model: string } | null;
  harness: LoopHarness;
  placement: LoopPlacement;
}) {
  const [model, setModel] = useAutosave(initialModel, (agentModel) =>
    savePersonal({ agentModel }),
  );
  const [harness, setHarness] = useAutosave(initialHarness, (agentHarness) =>
    savePersonal({ agentHarness }),
  );
  const [placement, setPlacement] = useAutosave(
    initialPlacement,
    (agentPlacement) => savePersonal({ agentPlacement }),
  );
  return (
    <section className="cloud-settings-section" aria-label="Defaults">
      <div className="cloud-setting-rows">
        <SettingRow label="Model" htmlFor="setting-agent-model">
          <Select
            id="setting-agent-model"
            value={model ? agentModelValue(model.providerId, model.model) : ""}
            onChange={(event) =>
              setModel(parseAgentModelValue(event.target.value))
            }
          >
            <option value="">{placementLabels.automatic}</option>
            {providers.flatMap((provider) =>
              provider.models.map((entry) => (
                <option
                  key={agentModelValue(provider.id, entry)}
                  value={agentModelValue(provider.id, entry)}
                >
                  {`${provider.name} · ${entry}`}
                </option>
              )),
            )}
          </Select>
        </SettingRow>
        <SettingRow label="Harness" htmlFor="setting-agent-harness">
          <Select
            id="setting-agent-harness"
            value={harness}
            onChange={(event) => setHarness(event.target.value as LoopHarness)}
          >
            {loopHarnesses.map((entry) => (
              <option key={entry} value={entry}>
                {harnessLabels[entry]}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SettingRow label="Placement" htmlFor="setting-agent-placement">
          <Select
            id="setting-agent-placement"
            value={placement}
            onChange={(event) =>
              setPlacement(event.target.value as LoopPlacement)
            }
          >
            {loopPlacements.map((entry) => (
              <option key={entry} value={entry}>
                {placementLabels[entry]}
              </option>
            ))}
          </Select>
        </SettingRow>
      </div>
    </section>
  );
}

export function ProjectUpdateCadenceSetting({
  cadence: initial,
  writable,
}: {
  cadence: ProjectUpdateCadence;
  writable: boolean;
}) {
  const [cadence, setCadence] = useAutosave(initial, (projectUpdateCadence) =>
    call(
      api.PATCH("/organization-settings", { body: { projectUpdateCadence } }),
    ),
  );
  return (
    <section className="cloud-settings-section" aria-label="Cadence">
      <div className="cloud-setting-rows">
        <SettingRow
          label="Default update cadence"
          htmlFor="setting-update-cadence"
        >
          <Select
            id="setting-update-cadence"
            value={cadence}
            disabled={!writable}
            onChange={(event) =>
              setCadence(event.target.value as ProjectUpdateCadence)
            }
          >
            {projectUpdateCadences.map((value) => (
              <option key={value} value={value}>
                {projectUpdateCadenceLabels[value]}
              </option>
            ))}
          </Select>
        </SettingRow>
      </div>
    </section>
  );
}
