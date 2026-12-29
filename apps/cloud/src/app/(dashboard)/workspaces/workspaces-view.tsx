"use client";

import { LoadingState } from "@machdoch/product-ui/loading-state";
import { useState } from "react";
import { FolderTree, Plus, RefreshCw } from "lucide-react";
import { cancelFleetTasks } from "@/lib/cancel-fleet-tasks";
import {
  canOpenSessions,
  type FleetSessionTarget,
} from "@/lib/fleet-session-routing";
import { PageHeader } from "@/components/cloud/page-header";
import { SearchField } from "@/components/cloud/search-field";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DeviceWorkspaces } from "./device-workspaces";
import { NewSessionDialog } from "./new-session-dialog";
import { useFleetStatus } from "./use-fleet-status";
import { useOpenFleetSession } from "./use-open-fleet-session";
import { overviewDevices } from "./workspace-overview";

export function WorkspacesView(): React.ReactElement {
  const { status, loading, error, refresh } = useFleetStatus();
  const openSession = useOpenFleetSession();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [starting, setStarting] = useState<FleetSessionTarget | null>(null);
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const [commandError, setCommandError] = useState<string | null>(null);
  const allDevices = status?.devices ?? [];
  const launchable = allDevices.filter(canOpenSessions);
  const devices = overviewDevices(allDevices, query);

  const startSession = async (target: FleetSessionTarget): Promise<void> => {
    setStarting(target);
    setCommandError(null);
    try {
      await openSession([target]);
    } catch (reason) {
      setCommandError((reason as Error).message);
    } finally {
      setStarting(null);
    }
  };

  const stopTask = async (instanceId: string, taskId: string) => {
    const device = allDevices.find((entry) => entry.instanceId === instanceId);
    if (!device) return;
    setStopping((current) => new Set(current).add(taskId));
    setCommandError(null);
    const [result] = await cancelFleetTasks([
      { instanceId, displayName: device.displayName, taskId },
    ]);
    if (result?.error) setCommandError(result.error);
    setStopping((current) => {
      const next = new Set(current);
      next.delete(taskId);
      return next;
    });
    await refresh();
  };

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PageHeader title="Workspaces" className="mb-0">
        {allDevices.length > 0 && (
          <SearchField
            label="Search workspaces and sessions"
            value={query}
            onChange={setQuery}
          />
        )}
        <Button
          variant="ghost"
          size="icon"
          disabled={loading}
          onClick={() => void refresh()}
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={cn(loading && "motion-safe:animate-spin")} />
        </Button>
        {launchable.length ? (
          <Button data-create="" onClick={() => setCreating(true)}>
            <Plus />
            New session
          </Button>
        ) : null}
      </PageHeader>
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm"
        >
          <p className="min-w-0 flex-1 text-destructive">
            {error}
            {status ? " Showing the last known status." : ""}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void refresh()}
          >
            Retry
          </Button>
        </div>
      ) : null}
      {commandError ? (
        <p
          role="alert"
          className="whitespace-pre-wrap rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {commandError}
        </p>
      ) : null}
      {!status && loading ? (
        <LoadingState label="Loading workspaces…" />
      ) : !status ? (
        <p
          role="status"
          className="grid min-h-60 place-items-center rounded-xl border text-sm text-muted-foreground"
        >
          Workspaces could not be loaded.
        </p>
      ) : !allDevices.length ? (
        <div className="cloud-empty">
          <FolderTree aria-hidden="true" />
          <p>No devices connected.</p>
          <Button asChild variant="outline" size="sm">
            <a href="/instances">Add a device</a>
          </Button>
        </div>
      ) : !devices.length ? (
        <p
          role="status"
          className="rounded-xl border px-4 py-10 text-center text-sm text-muted-foreground"
        >
          No matching workspaces or sessions.
        </p>
      ) : (
        devices.map((overview) => (
          <DeviceWorkspaces
            key={overview.device.instanceId}
            overview={overview}
            managerVersion={status.managerVersion}
            filtered={Boolean(query.trim())}
            startingWorkspace={
              starting?.instanceId === overview.device.instanceId
                ? starting.workspace
                : null
            }
            startDisabled={starting !== null}
            stoppingTasks={stopping}
            onStartSession={(workspace) =>
              void startSession({
                instanceId: overview.device.instanceId,
                workspace,
              })
            }
            onStopTask={(taskId) =>
              void stopTask(overview.device.instanceId, taskId)
            }
          />
        ))
      )}
      <NewSessionDialog
        open={creating}
        onOpenChange={setCreating}
        devices={launchable}
        onStart={openSession}
      />
    </section>
  );
}
