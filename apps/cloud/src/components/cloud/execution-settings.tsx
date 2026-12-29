"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Sparkles } from "lucide-react";
import type { CloudAiProvider } from "@machdoch/fleet-protocol/cloud-providers";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import type { ExecutionProfile } from "@machdoch/fleet-protocol/cloud-execution";
import type { ExecutionSandbox } from "@machdoch/fleet-protocol/cloud-sandbox";
import { Button } from "@/components/ui/button";
import { ExecutionProfileForm } from "./execution-profile-form";
import { ExecutionRunners } from "./execution-runners";
import { ExecutionSandboxStatus } from "./execution-sandbox";
import { api, call } from "@/api/client";
import { executionTargetLabels, profileAgentLabel } from "./execution-labels";
import { SettingsActions } from "./settings-page";

function repositoryName(url: string): string {
  return new URL(url).pathname.slice(1).replace(/\.git$/, "");
}

export function ExecutionSettings({
  workspace,
  profiles,
  providers,
  focusProjectId,
}: {
  workspace: CloudWorkspace;
  profiles: ExecutionProfile[];
  providers: CloudAiProvider[];
  focusProjectId: string | null;
}) {
  const router = useRouter();
  const focused = workspace.projects.some(
    (project) => project.id === focusProjectId,
  )
    ? focusProjectId
    : null;
  const [editing, setEditing] = useState<ExecutionProfile | "new" | null>(() =>
    focused
      ? (profiles.find((profile) => profile.projectId === focused) ?? "new")
      : null,
  );
  const [selected, setSelected] = useState<ExecutionProfile | null>(null);
  const [sandbox, setSandbox] = useState<ExecutionSandbox | null>(null);
  const [sandboxError, setSandboxError] = useState("");
  useEffect(() => {
    call(api.GET("/execution-settings"))
      .then((result) => setSandbox(result.sandbox))
      .catch((reason: Error) => setSandboxError(reason.message));
  }, []);
  return (
    <div className="cloud-settings">
      {workspace.projects.length > 0 && (
        <SettingsActions>
          <Button data-create="" onClick={() => setEditing("new")}>
            <Plus />
            Set up a project
          </Button>
        </SettingsActions>
      )}
      <section className="cloud-settings-section" aria-label="Projects">
        {!profiles.length && (
          <p className="cloud-settings-empty">
            {workspace.projects.length
              ? "Connect a repository so AI can work on your issues."
              : "Create a project first."}
          </p>
        )}
        <ul className="cloud-member-list">
          {profiles.map((entry) => {
            const name = repositoryName(entry.repository);
            return (
              <li key={entry.id} aria-label={name}>
                <div>
                  <strong>
                    {name}
                    {entry.autopilot && entry.enabled && (
                      <span className="cloud-task-state" data-state="running">
                        <Sparkles size={12} aria-hidden="true" /> Autopilot
                      </span>
                    )}
                    {!entry.enabled && (
                      <span className="cloud-task-state" data-state="paused">
                        Paused
                      </span>
                    )}
                  </strong>
                  <span>
                    {[
                      workspace.projects.find(
                        (project) => project.id === entry.projectId,
                      )?.name,
                      entry.branch ?? "Default branch",
                      entry.requiredChecks.length
                        ? `${entry.requiredChecks.length} ${entry.requiredChecks.length === 1 ? "check" : "checks"}`
                        : "No checks",
                      profileAgentLabel(entry),
                      entry.target !== "cloud" &&
                        executionTargetLabels[entry.target],
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <div className="cloud-row-actions">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-pressed={selected?.id === entry.id}
                    onClick={() =>
                      setSelected(selected?.id === entry.id ? null : entry)
                    }
                  >
                    Runners
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Edit ${name}`}
                    onClick={() => setEditing(entry)}
                  >
                    Edit
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      {selected && <ExecutionRunners profile={selected} />}
      {sandboxError && (
        <p role="alert" className="cloud-error">
          {sandboxError}
        </p>
      )}
      {sandbox &&
        sandbox.missing.length > 0 &&
        profiles.some((entry) => entry.target === "cloud") && (
          <ExecutionSandboxStatus sandbox={sandbox} />
        )}
      <ExecutionProfileForm
        open={editing !== null}
        profile={editing && editing !== "new" ? editing : null}
        projectId={editing === "new" && focused ? focused : undefined}
        workspace={workspace}
        providers={providers}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          setSelected(null);
          router.refresh();
        }}
      />
    </div>
  );
}
