import { LoaderCircle, PackageOpen } from "lucide-react";
import { useMemo, useState, type JSX } from "react";
import { MessageRow } from "@machdoch/product-ui/message-row";
import { StableLabel } from "@machdoch/product-ui/stable-label";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import { EmptyState } from "@machdoch/media-studio/tauri/ui/components/ui/empty-state.js";
import { ProgressBar } from "@machdoch/media-studio/tauri/ui/components/ui/progress-bar.js";
import { SearchField } from "@machdoch/media-studio/tauri/ui/components/ui/search-field.js";
import {
  SUBMIT_SHORTCUT_ACTION_PROPS,
  SubmitShortcut,
} from "@machdoch/media-studio/tauri/ui/components/ui/submit-shortcut.js";
import { ComponentRow } from "./component-row";
import { ComponentStorage } from "./component-storage";
import {
  GROUP_LABELS,
  GROUPS,
  isInstallable,
  matchesSearch,
  matchesView,
  type ComponentView,
} from "./component-views";
import { ComponentViewsNav } from "./component-views-nav";
import { InstallButton } from "./install-button";
import {
  formatBytes,
  formatDuration,
  hasPausedFiles,
  installApi,
  isActive,
  isResumable,
  pendingInstall,
  type InstallComponent,
  type InstallOverview,
} from "./install-api";
import {
  useInstallCommand,
  useInstallSnapshot,
  type RunInstallCommand,
} from "./install-store";

const totalOf = (
  components: readonly InstallComponent[],
  bytes: (component: InstallComponent) => number,
): number =>
  components.reduce((total, component) => total + bytes(component), 0);

const activitySummary = (
  active: readonly InstallComponent[],
  pausedCount: number,
  bytesPerSecond: number | null,
): string => {
  const total = totalOf(active, (component) => component.downloadBytes);
  const received = totalOf(active, (component) => component.received);
  const rate = active.length > 0 && bytesPerSecond ? bytesPerSecond : null;
  return [
    active.length > 0
      ? `${active.length} active · ${formatBytes(received)} of ${formatBytes(total)}`
      : null,
    pausedCount > 0 ? `${pausedCount} paused` : null,
    rate ? `${formatBytes(rate)}/s` : null,
    rate && total > received
      ? `${formatDuration((total - received) / rate)} left`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
};

const selectionSummary = (included: readonly InstallComponent[]): string => {
  if (included.length === 0) return "";
  const download = formatBytes(
    totalOf(included, (component) =>
      Math.max(0, component.downloadBytes - component.received),
    ),
  );
  const disk = formatBytes(
    totalOf(included, (component) => component.remainingBytes),
  );
  return [
    included.length === 1 ? "1 component" : `${included.length} components`,
    download === disk ? download : `${download} download`,
    download === disk ? null : `${disk} on disk`,
  ]
    .filter(Boolean)
    .join(" · ");
};

function ComponentsBrowser({
  overview,
  firstRun,
  view,
  query,
  onViewChange,
  onClose,
  bytesPerSecond,
  run,
  pending,
  error,
}: {
  overview: InstallOverview;
  firstRun: boolean;
  view: ComponentView;
  query: string;
  onViewChange: (view: ComponentView) => void;
  onClose: () => void;
  bytesPerSecond: number | null;
  run: RunInstallCommand;
  pending: boolean;
  error: string | null;
}): JSX.Element {
  const { components } = overview;
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        firstRun
          ? components
              .filter((component) => matchesView(component, "recommended"))
              .map((component) => component.id)
          : [],
      ),
  );

  const chosen = useMemo(
    () =>
      components.filter(
        (component) => selected.has(component.id) && isInstallable(component),
      ),
    [components, selected],
  );
  const included = useMemo(
    () =>
      pendingInstall(
        chosen.map((component) => component.id),
        components,
      ),
    [chosen, components],
  );
  const matching = useMemo(
    () =>
      components.filter((component) => matchesSearch(component, query.trim())),
    [components, query],
  );
  const visible = matching.filter((component) => matchesView(component, view));
  const active = components.filter((component) => isActive(component.state));
  const paused = components.filter(hasPausedFiles);
  const started = components.some(
    ({ state }) =>
      state === "complete" || isActive(state) || isResumable(state),
  );

  const diskBytes = totalOf(included, (component) => component.remainingBytes);
  const shortfall =
    overview.freeBytes !== null && diskBytes > overview.freeBytes
      ? `Not enough space. ${formatBytes(diskBytes)} needed, ${formatBytes(overview.freeBytes)} free.`
      : null;
  const failure = error ?? shortfall;

  const select = (id: string, value: boolean) => {
    const next = new Set(selected);
    if (value) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  return (
    <>
      <div className="grid min-h-0 flex-1 max-md:grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="flex min-h-0 min-w-0 flex-col border-slate-800 bg-slate-900/40 md:border-r">
          <ComponentViewsNav
            components={matching}
            view={view}
            onViewChange={onViewChange}
          />
          <ComponentStorage overview={overview} pending={pending} run={run} />
        </aside>
        <div
          key={view}
          className="min-h-0 overflow-y-auto [scrollbar-gutter:stable]"
        >
          {GROUPS.map((group) => {
            const rows = visible.filter(
              (component) => component.group === group,
            );
            if (rows.length === 0) return null;
            return (
              <section key={group} aria-label={GROUP_LABELS[group]}>
                {view === group ? null : (
                  <h3 className="sticky top-0 z-10 border-b border-slate-800/70 bg-slate-950 px-4 py-2 text-xs font-medium text-slate-400">
                    {GROUP_LABELS[group]}
                  </h3>
                )}
                <ul>
                  {rows.map((component) => (
                    <ComponentRow
                      key={component.id}
                      component={component}
                      components={components}
                      selected={selected.has(component.id)}
                      neededBy={chosen.filter((other) =>
                        other.requires.includes(component.id),
                      )}
                      onSelect={(value) => select(component.id, value)}
                      run={run}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          {visible.length === 0 ? (
            <EmptyState
              icon={PackageOpen}
              title={
                query.trim()
                  ? "No matching components"
                  : view === "downloads"
                    ? "No downloads"
                    : "No components"
              }
              className="h-full border-0 bg-transparent"
            />
          ) : null}
        </div>
      </div>
      <section
        aria-label="Activity"
        className="relative flex shrink-0 items-center gap-2 border-t border-slate-800 px-4 py-3"
      >
        {active.length > 0 ? (
          <ProgressBar
            label="Overall progress"
            value={totalOf(active, (component) => component.received)}
            max={totalOf(active, (component) => component.downloadBytes)}
            className="absolute inset-x-0 top-0 h-0.5 rounded-none"
          />
        ) : null}
        <MessageRow
          tone={failure ? "error" : "hint"}
          lines={2}
          fill
          className="flex flex-col justify-center tabular-nums"
        >
          {failure ? (
            <span>{failure}</span>
          ) : (
            <>
              <span>
                {activitySummary(active, paused.length, bytesPerSecond)}
              </span>
              <span className="text-slate-200">
                {selectionSummary(included)}
              </span>
            </>
          )}
        </MessageRow>
        {active.length > 0 ? (
          <Button
            variant="ghost"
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
            variant="ghost"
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
        <Button variant="outline" onClick={onClose}>
          <StableLabel options={["Done", "Skip"]}>
            {firstRun && !started ? "Skip" : "Done"}
          </StableLabel>
        </Button>
        <InstallButton
          disabled={pending || chosen.length === 0 || shortfall !== null}
          ids={chosen.map((component) => component.id)}
          components={components}
          run={run}
          onStarted={() => setSelected(new Set())}
          {...SUBMIT_SHORTCUT_ACTION_PROPS}
        >
          Install
        </InstallButton>
      </section>
    </>
  );
}

export function ComponentsDialog({
  firstRun = false,
  onClose,
}: {
  firstRun?: boolean;
  onClose: () => void;
}): JSX.Element {
  const { overview, error: pollError, bytesPerSecond } = useInstallSnapshot();
  const { run, pending, error } = useInstallCommand();
  const [view, setView] = useState<ComponentView>(
    firstRun ? "recommended" : "all",
  );
  const [query, setQuery] = useState("");

  const search = (value: string) => {
    if (value.trim() && !query.trim()) setView("all");
    setQuery(value);
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      commandOverlayId="components"
    >
      <DialogContent
        className="app-settings-dialog h-[min(48rem,calc(100dvh-2rem))] overflow-hidden border-slate-800 bg-slate-950 p-0 text-slate-100 sm:max-w-5xl"
        aria-describedby={undefined}
      >
        <SubmitShortcut className="flex min-h-0 flex-col">
          <header className="flex shrink-0 items-center gap-4 border-b border-slate-800 py-3 pr-14 pl-5">
            <DialogTitle>Components</DialogTitle>
            <SearchField
              aria-label="Search components"
              placeholder="Search"
              containerClassName="ml-auto w-72 min-w-0"
              value={query}
              onChange={(event) => search(event.target.value)}
            />
          </header>
          {overview ? (
            <ComponentsBrowser
              overview={overview}
              firstRun={firstRun}
              view={view}
              query={query}
              onViewChange={setView}
              onClose={onClose}
              bytesPerSecond={bytesPerSecond}
              run={run}
              pending={pending}
              error={error ?? pollError}
            />
          ) : (
            <div className="grid flex-1 place-items-center p-6">
              {pollError ? (
                <p role="alert" className="text-sm text-red-300">
                  {pollError}
                </p>
              ) : (
                <LoaderCircle
                  className="size-5 animate-spin text-slate-400"
                  aria-label="Loading components"
                />
              )}
            </div>
          )}
        </SubmitShortcut>
      </DialogContent>
    </Dialog>
  );
}
