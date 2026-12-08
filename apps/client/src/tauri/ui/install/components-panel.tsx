import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  LoaderCircle,
} from "lucide-react";
import { useMemo, useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { ProgressBar } from "@machdoch/media-studio/tauri/ui/components/ui/progress-bar.js";
import { SearchField } from "@machdoch/media-studio/tauri/ui/components/ui/search-field.js";
import {
  hasMediaHost,
  open,
} from "@machdoch/media-studio/tauri/ui/media/media-platform.js";
import {
  errorText,
  formatBytes,
  formatDuration,
  hasPausedFiles,
  installApi,
  isActive,
  isResumable,
  needsRepair,
  problemOf,
  withRequirements,
  type Backend,
  type BackendChoice,
  type ComponentGroup,
  type FileState,
  type InstallComponent,
  type InstallFile,
  type InstallOverview,
} from "./install-api";
import { useInstallCommand, useInstallSnapshot } from "./install-store";

const GROUPS: ReadonlyArray<{ id: ComponentGroup; label: string }> = [
  { id: "speech", label: "Speech" },
  { id: "runtimes", label: "Runtimes" },
  { id: "models", label: "Models" },
];

const STATE_LABELS: Record<FileState, string> = {
  missing: "Not installed",
  queued: "Queued",
  downloading: "Downloading",
  paused: "Paused",
  partial: "Partial",
  verifying: "Verifying",
  preparing: "Preparing",
  complete: "Installed",
  failed: "Failed",
  corrupt: "Corrupt",
  outdated: "Update available",
};

const BACKEND_LABELS: Record<Backend, string> = {
  directml: "DirectML",
  cuda: "CUDA",
  cpu: "CPU",
};

const BACKENDS: ReadonlyArray<{ value: BackendChoice; label: string }> = [
  { value: "auto", label: "Automatic" },
  ...Object.entries(BACKEND_LABELS).map(([value, label]) => ({
    value: value as Backend,
    label,
  })),
];

const SEARCH_THRESHOLD = 8;

type Run = (task: () => Promise<InstallOverview>) => void;

const fileName = (path: string): string => path.split("/").pop() ?? path;

function FileRow({
  file,
  onAction,
}: {
  file: InstallFile;
  onAction: (action: "pause" | "resume" | "cancel", path: string) => void;
}): JSX.Element {
  const active = isActive(file.state);
  const resumable = isResumable(file.state);
  return (
    <li className="grid gap-1 py-1.5 text-xs" data-file={file.path}>
      <div className="flex items-center gap-2">
        <span
          className="min-w-0 flex-1 truncate text-slate-300"
          title={file.path}
        >
          {fileName(file.path)}
        </span>
        <span className="text-slate-500">{formatBytes(file.size)}</span>
        <span
          className="w-28 text-right text-slate-400"
          data-state={file.state}
        >
          {STATE_LABELS[file.state]}
        </span>
        {!file.derived && active ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onAction("pause", file.path)}
          >
            Pause
          </Button>
        ) : null}
        {!file.derived && resumable ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onAction("resume", file.path)}
          >
            Resume
          </Button>
        ) : null}
        {!file.derived && (active || resumable) ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onAction("cancel", file.path)}
          >
            Cancel
          </Button>
        ) : null}
      </div>
      {file.state === "downloading" ? (
        <ProgressBar
          label={`${fileName(file.path)} progress`}
          value={file.received}
          max={file.size}
        />
      ) : null}
      {file.reason ? (
        <p
          className={
            file.state === "downloading" ? "text-amber-300" : "text-red-300"
          }
        >
          {file.reason}
        </p>
      ) : null}
    </li>
  );
}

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

function ComponentRow({
  component,
  components,
  selected,
  onSelect,
  run,
}: {
  component: InstallComponent;
  components: readonly InstallComponent[];
  selected: boolean;
  onSelect: (selected: boolean) => void;
  run: Run;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [license, setLicense] = useState<string | null>(null);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [licenseError, setLicenseError] = useState<string | null>(null);
  const active = isActive(component.state);
  const installed = component.state === "complete";
  const resumable = hasPausedFiles(component);
  const ids = [component.id];
  const retryReason = active
    ? (component.files.find(
        (file) => file.state === "downloading" && file.reason,
      )?.reason ?? null)
    : null;
  const problem = active ? retryReason : problemOf(component);
  const retrying = retryReason !== null;

  const toggleLicense = async () => {
    if (licenseOpen) {
      setLicenseOpen(false);
      return;
    }
    setLicenseOpen(true);
    if (license !== null) return;
    try {
      setLicense(await installApi.license(component.id));
      setLicenseError(null);
    } catch (error) {
      setLicenseError(errorText(error));
    }
  };

  const fileAction = (action: "pause" | "resume" | "cancel", path: string) =>
    run(() => installApi[action]({ paths: [path] }));

  return (
    <li
      className="grid gap-2 border-b border-slate-800/70 py-3 last:border-b-0"
      data-component={component.id}
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-0 flex-1 items-center gap-2">
          <input
            type="checkbox"
            aria-label={`Select ${component.name}`}
            checked={selected || installed}
            disabled={installed || active || component.fit === "unsupported"}
            onChange={(event) => onSelect(event.target.checked)}
          />
          <span className="truncate text-[13px] font-medium text-slate-200">
            {component.name}
          </span>
        </label>
        <span className="text-xs text-slate-500">
          {formatBytes(component.downloadBytes)}
        </span>
        <span
          className="w-32 text-right text-xs text-slate-300"
          data-state={component.state}
        >
          {STATE_LABELS[component.state]}
        </span>
      </div>
      {active ? (
        <ProgressBar
          label={`${component.name} progress`}
          value={component.state === "preparing" ? null : component.received}
          max={component.downloadBytes}
        />
      ) : null}
      {problem ? (
        <p
          className={
            retrying ? "text-xs text-amber-300" : "text-xs text-red-300"
          }
          data-testid="component-problem"
        >
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
          Files
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void toggleLicense()}
          aria-expanded={licenseOpen}
        >
          {component.licenseName}
        </Button>
        {component.fit !== "fits" ? (
          <span
            className="px-2 text-xs text-amber-300"
            data-fit={component.fit}
          >
            {component.fit === "unsupported"
              ? "Unsupported on this device"
              : "Needs offloading"}
          </span>
        ) : null}
        <span className="flex-1" />
        {component.state === "missing" || component.state === "outdated" ? (
          <Button
            size="xs"
            variant="outline"
            disabled={component.fit === "unsupported"}
            onClick={() => run(() => installApi.start(ids))}
          >
            {component.state === "outdated" ? "Update" : "Install"}
          </Button>
        ) : null}
        {active ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => run(() => installApi.pause({ components: ids }))}
          >
            Pause
          </Button>
        ) : null}
        {resumable ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => run(() => installApi.resume({ components: ids }))}
          >
            Resume
          </Button>
        ) : null}
        {active || resumable ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => run(() => installApi.cancel({ components: ids }))}
          >
            Cancel
          </Button>
        ) : null}
        {!active && needsRepair(component) ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => run(() => installApi.repair(ids))}
          >
            {component.state === "corrupt" ? "Repair" : "Retry"}
          </Button>
        ) : null}
        {!active && component.state !== "missing" ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              if (window.confirm(deleteQuestion(component, components))) {
                run(() => installApi.remove(component.id));
              }
            }}
          >
            Delete
          </Button>
        ) : null}
      </div>
      {licenseOpen ? (
        <div className="max-h-64 overflow-auto rounded-md border border-slate-800 bg-slate-950/60 p-3">
          {licenseError ? (
            <p role="alert" className="text-xs text-red-300">
              {licenseError}
            </p>
          ) : license === null ? (
            <LoaderCircle
              className="size-4 animate-spin text-slate-400"
              aria-label="Loading license"
            />
          ) : (
            <pre
              className="text-xs whitespace-pre-wrap text-slate-300"
              aria-label={`${component.name} license`}
            >
              {license}
            </pre>
          )}
        </div>
      ) : null}
      {expanded ? (
        <ul className="grid divide-y divide-slate-800/60 pl-6">
          {component.files.map((file) => (
            <FileRow key={file.path} file={file} onAction={fileAction} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Activity({
  components,
  bytesPerSecond,
  run,
  pending,
}: {
  components: readonly InstallComponent[];
  bytesPerSecond: number | null;
  run: Run;
  pending: boolean;
}): JSX.Element | null {
  const active = components.filter((component) => isActive(component.state));
  const paused = components.filter(hasPausedFiles);
  if (active.length === 0 && paused.length === 0) return null;

  const total = active.reduce(
    (sum, component) => sum + component.downloadBytes,
    0,
  );
  const received = active.reduce(
    (sum, component) => sum + component.received,
    0,
  );
  const remaining = Math.max(0, total - received);
  const parts = [
    active.length > 0
      ? `${active.length} active · ${formatBytes(received)} of ${formatBytes(total)}`
      : null,
    paused.length > 0 ? `${paused.length} paused` : null,
    bytesPerSecond !== null && bytesPerSecond > 0 && active.length > 0
      ? `${formatBytes(bytesPerSecond)}/s`
      : null,
    bytesPerSecond !== null && bytesPerSecond > 0 && remaining > 0
      ? `${formatDuration(remaining / bytesPerSecond)} left`
      : null,
  ].filter(Boolean);

  return (
    <section
      className="sticky top-0 z-10 grid gap-2 rounded-lg border border-slate-800/70 bg-slate-900/95 p-3 backdrop-blur"
      aria-label="Activity"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="min-w-0 flex-1 text-xs text-slate-300 tabular-nums"
          role="status"
        >
          {parts.join(" · ")}
        </span>
        {active.length > 0 ? (
          <Button
            size="xs"
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(() =>
                installApi.pause({
                  components: active.map((component) => component.id),
                }),
              )
            }
          >
            Pause all
          </Button>
        ) : null}
        {paused.length > 0 ? (
          <Button
            size="xs"
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(() =>
                installApi.resume({
                  components: paused.map((component) => component.id),
                }),
              )
            }
          >
            Resume all
          </Button>
        ) : null}
      </div>
      {active.length > 0 ? (
        <ProgressBar label="Overall progress" value={received} max={total} />
      ) : null}
    </section>
  );
}

export function ComponentsPanel(): JSX.Element {
  const { overview, error: pollError, bytesPerSecond } = useInstallSnapshot();
  const { run, pending, error } = useInstallCommand();
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [query, setQuery] = useState("");

  const selected = useMemo(
    () =>
      chosen ??
      new Set(
        overview?.components
          .filter(
            (component) =>
              component.recommended && component.fit !== "unsupported",
          )
          .map((component) => component.id) ?? [],
      ),
    [chosen, overview],
  );

  const pendingSelection = useMemo(
    () =>
      overview?.components.filter(
        (component) =>
          selected.has(component.id) &&
          (component.state === "missing" || component.state === "outdated"),
      ) ?? [],
    [overview, selected],
  );
  const requiredBytes = useMemo(
    () =>
      withRequirements(
        pendingSelection.map((component) => component.id),
        overview?.components ?? [],
      ).reduce((total, component) => total + component.remainingBytes, 0),
    [overview, pendingSelection],
  );

  if (!hasMediaHost()) {
    return (
      <p className="text-sm text-slate-400">
        Open the desktop app to install components.
      </p>
    );
  }
  if (!overview) {
    return pollError ? (
      <p role="alert" className="text-sm text-red-300">
        {pollError}
      </p>
    ) : (
      <LoaderCircle
        className="size-5 animate-spin text-slate-400"
        aria-label="Loading components"
      />
    );
  }

  const chooseLocation = async () => {
    const folder = await open({
      directory: true,
      multiple: false,
      title: "Choose component folder",
    });
    if (typeof folder === "string") run(() => installApi.setLocation(folder));
  };

  const notEnoughSpace =
    overview.freeBytes !== null && requiredBytes > overview.freeBytes;
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? overview.components.filter((component) =>
        component.name.toLowerCase().includes(needle),
      )
    : overview.components;
  const locked = pending || overview.busy || overview.moving;

  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5"
      aria-label="Components"
    >
      <section
        className="grid grid-cols-[minmax(0,1fr)] gap-2"
        aria-label="Storage location"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="min-w-0 flex-1 truncate font-mono text-xs text-slate-300"
            title={overview.location}
          >
            {overview.location}
          </span>
          {overview.moving ? (
            <span
              className="flex items-center gap-1.5 text-xs text-slate-300"
              role="status"
            >
              <LoaderCircle className="size-3.5 animate-spin" />
              Moving…
            </span>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={locked}
                onClick={() => void chooseLocation()}
              >
                <FolderOpen />
                Change
              </Button>
              {overview.location !== overview.defaultLocation ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locked}
                  onClick={() => run(() => installApi.setLocation(null))}
                >
                  Use default
                </Button>
              ) : null}
            </>
          )}
        </div>
        <p
          className={
            notEnoughSpace ? "text-xs text-red-300" : "text-xs text-slate-400"
          }
          data-testid="install-space"
        >
          {overview.freeBytes === null
            ? "Free space unknown"
            : `${formatBytes(overview.freeBytes)} free`}
          {requiredBytes > 0 ? ` · ${formatBytes(requiredBytes)} required` : ""}
        </p>
      </section>

      <section
        className="flex flex-wrap items-center gap-2"
        aria-label="Backend"
      >
        <span className="text-[13px] text-slate-200">Backend</span>
        <select
          aria-label="Backend"
          className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-200"
          value={overview.backendChoice}
          disabled={pending}
          onChange={(event) =>
            run(() =>
              installApi.setBackend(event.target.value as BackendChoice),
            )
          }
        >
          {BACKENDS.map((backend) => (
            <option key={backend.value} value={backend.value}>
              {backend.value === "auto"
                ? `${backend.label} (${BACKEND_LABELS[overview.backend]})`
                : backend.label}
            </option>
          ))}
        </select>
      </section>

      <Activity
        components={overview.components}
        bytesPerSecond={bytesPerSecond}
        run={run}
        pending={pending}
      />

      {overview.components.length > SEARCH_THRESHOLD ? (
        <SearchField
          aria-label="Search components"
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}

      {GROUPS.map((group) => {
        const components = visible.filter(
          (component) => component.group === group.id,
        );
        if (components.length === 0) return null;
        return (
          <section
            key={group.id}
            className="grid gap-1"
            aria-label={group.label}
          >
            <h3 className="px-1 text-xs font-semibold tracking-wide text-slate-400 uppercase">
              {group.label}
            </h3>
            <ul className="grid rounded-lg border border-slate-800/70 px-3">
              {components.map((component) => (
                <ComponentRow
                  key={component.id}
                  component={component}
                  components={overview.components}
                  selected={selected.has(component.id)}
                  onSelect={(value) => {
                    const next = new Set(selected);
                    if (value) next.add(component.id);
                    else next.delete(component.id);
                    setChosen(next);
                  }}
                  run={run}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {visible.length === 0 ? (
        <p className="text-sm text-slate-400">No matching components</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={pending || pendingSelection.length === 0 || notEnoughSpace}
          onClick={() =>
            run(() =>
              installApi.start(
                pendingSelection.map((component) => component.id),
              ),
            )
          }
        >
          Install selected
        </Button>
        <Button
          variant="outline"
          disabled={pending || overview.moving}
          onClick={() => run(installApi.verify)}
        >
          Verify all
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}
