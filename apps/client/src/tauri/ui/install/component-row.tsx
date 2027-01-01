import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CirclePause,
  LoaderCircle,
  Pause,
  Play,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useId, useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { ProgressBar } from "@machdoch/media-studio/tauri/ui/components/ui/progress-bar.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import { ComponentDetails } from "./component-details";
import {
  formatBytes,
  hasPausedFiles,
  installApi,
  isActive,
  needsRepair,
  problemOf,
  STATE_LABELS,
  type InstallComponent,
} from "./install-api";
import type { RunInstallCommand } from "./install-store";

const deleteQuestion = (
  component: InstallComponent,
  components: readonly InstallComponent[],
): string => {
  const dependents = components.filter(
    (other) =>
      other.state !== "missing" && other.requires.includes(component.id),
  );
  const question = `Delete ${component.name} (${formatBytes(component.diskBytes)}) from this device?`;
  return dependents.length === 0
    ? question
    : `${question} ${dependents.map((other) => other.name).join(", ")} will stop working until it is installed again.`;
};

const activeProblem = (component: InstallComponent): string | null =>
  component.files.find((file) => file.state === "downloading" && file.reason)
    ?.reason ?? null;

function StateIcon({
  component,
}: {
  component: InstallComponent;
}): JSX.Element {
  if (isActive(component.state))
    return <LoaderCircle className="size-4 animate-spin text-sky-300" />;
  if (component.state === "complete")
    return <CircleCheck className="size-4 text-emerald-300" />;
  if (needsRepair(component))
    return <TriangleAlert className="size-4 text-red-300" />;
  return <CirclePause className="size-4 text-slate-400" />;
}

function RowActions({
  component,
  components,
  run,
}: {
  component: InstallComponent;
  components: readonly InstallComponent[];
  run: RunInstallCommand;
}): JSX.Element {
  const { name, state } = component;
  const ids = [component.id];
  const active = isActive(state);
  const repair = !active && needsRepair(component);
  const resumable = !active && !repair && hasPausedFiles(component);
  const removable = !active && !resumable && state !== "missing";
  return (
    <div className="flex shrink-0 items-center gap-1">
      {active ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Pause ${name}`}
          onClick={() => run(() => installApi.pause({ components: ids }))}
        >
          <Pause />
        </Button>
      ) : null}
      {resumable ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Resume ${name}`}
          onClick={() => run(() => installApi.resume({ components: ids }))}
        >
          <Play />
        </Button>
      ) : null}
      {active || resumable ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Cancel ${name}`}
          onClick={() => run(() => installApi.cancel({ components: ids }))}
        >
          <X />
        </Button>
      ) : null}
      {repair ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => run(() => installApi.repair(ids))}
        >
          {state === "corrupt" ? "Repair" : "Retry"}
        </Button>
      ) : null}
      {removable ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Delete ${name}`}
          className="text-slate-400 hover:text-(--app-error)"
          onClick={() => {
            if (window.confirm(deleteQuestion(component, components)))
              run(() => installApi.remove(component.id));
          }}
        >
          <Trash2 />
        </Button>
      ) : null}
    </div>
  );
}

export function ComponentRow({
  component,
  components,
  selected,
  neededBy,
  onSelect,
  run,
}: {
  component: InstallComponent;
  components: readonly InstallComponent[];
  selected: boolean;
  neededBy: readonly InstallComponent[];
  onSelect: (selected: boolean) => void;
  run: RunInstallCommand;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const { name, state } = component;
  const active = isActive(state);
  const unsupported = component.fit === "unsupported";
  const choosable = state === "missing" || state === "outdated";
  const locked = neededBy.length > 0;
  const checked = choosable && (selected || locked);
  const problem = active ? activeProblem(component) : problemOf(component);
  const Choice = choosable ? "label" : "div";
  const notes = [
    component.licenseRequiresAcceptance ? component.licenseName : null,
    choosable && locked
      ? `Needed by ${neededBy.map((other) => other.name).join(", ")}`
      : null,
  ].filter(Boolean);
  const warning = unsupported
    ? "Not supported on this device"
    : component.fit === "needs-offloading"
      ? "Slower on this GPU"
      : null;
  const progress =
    state === "downloading" && component.downloadBytes > 0
      ? `${Math.floor((component.received / component.downloadBytes) * 100)}%`
      : null;

  return (
    <li
      className="relative border-b border-slate-800/70 last:border-b-0"
      data-component={component.id}
      data-state={state}
    >
      <div
        className={cn(
          "relative flex h-15 items-center gap-3 pr-2 pl-4 transition-colors",
          checked ? "bg-(--app-primary-soft)" : "hover:bg-(--app-hover)",
        )}
      >
        <Choice
          className={cn(
            "flex h-full min-w-0 flex-1 items-center gap-3",
            choosable && !unsupported && !locked && "cursor-pointer",
          )}
        >
          <span className="grid size-5 shrink-0 place-items-center">
            {choosable ? (
              <input
                type="checkbox"
                aria-label={`Select ${name}`}
                checked={checked}
                disabled={unsupported || locked}
                onChange={(event) => onSelect(event.target.checked)}
              />
            ) : (
              <StateIcon component={component} />
            )}
          </span>
          <span className="grid min-w-0 gap-0.5">
            <span
              className={cn(
                "truncate text-[13px] font-medium",
                unsupported ? "text-slate-400" : "text-slate-100",
              )}
            >
              {name}
            </span>
            {problem ? (
              <span
                role={active ? "status" : "alert"}
                className={cn(
                  "truncate text-xs",
                  active ? "text-amber-300" : "text-red-300",
                )}
                title={problem}
                data-testid="component-problem"
              >
                {problem}
              </span>
            ) : (
              <span
                className="truncate text-xs text-slate-400"
                data-fit={component.fit}
              >
                {warning ? (
                  <>
                    <span className="text-amber-300">{warning}</span>
                    {" · "}
                  </>
                ) : null}
                {[component.purpose, ...notes].join(" · ")}
              </span>
            )}
          </span>
        </Choice>
        <RowActions component={component} components={components} run={run} />
        <span className="grid w-24 shrink-0 gap-0.5 text-right text-xs text-slate-400 tabular-nums">
          <span className="text-slate-300">
            {formatBytes(
              state === "complete"
                ? component.diskBytes
                : component.downloadBytes,
            )}
          </span>
          <span className="h-4">
            {state === "missing" ? null : (progress ?? STATE_LABELS[state])}
          </span>
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`${name} details`}
          aria-expanded={expanded}
          aria-controls={expanded ? detailsId : undefined}
          className="text-slate-400"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </Button>
        {active ? (
          <ProgressBar
            label={`${name} progress`}
            value={state === "preparing" ? null : component.received}
            max={component.downloadBytes}
            className="absolute inset-x-0 bottom-0 h-0.5 rounded-none"
          />
        ) : null}
      </div>
      {expanded ? (
        <ComponentDetails
          id={detailsId}
          component={component}
          requirements={components.filter((other) =>
            component.requires.includes(other.id),
          )}
          problem={problem}
          run={run}
        />
      ) : null}
    </li>
  );
}
