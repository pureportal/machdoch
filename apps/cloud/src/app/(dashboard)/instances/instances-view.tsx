"use client";

import { LoadingState } from "@machdoch/product-ui/loading-state";
import { Monitor, RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
import { AddClient } from "@/components/enrollment/add-client";
import { PageHeader } from "@/components/cloud/page-header";
import { SearchField } from "@/components/cloud/search-field";
import { ShowMore } from "@/components/show-more";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { formatRelativeTime, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DeviceList } from "./device-list";
import type { ClientMember } from "./agent-access-field";
import { DeviceDetails } from "./device-details";
import {
  selectDevices,
  summarizeFleet,
  type DeviceFilter,
  type DeviceSort,
} from "./fleet-overview";
import { FleetSummary } from "./fleet-summary";
import { useFleetInstances } from "./use-fleet-instances";

export function InstancesView({
  cloudUrl,
  manager,
  members,
}: {
  cloudUrl: string;
  manager: boolean;
  members: ClientMember[];
}): React.ReactElement {
  const { instances, loading, error, updatedAt, load } = useFleetInstances();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<DeviceFilter>("active");
  const [sort, setSort] = useState<DeviceSort>("status");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedTrigger = useRef<HTMLButtonElement | null>(null);
  const refreshButton = useRef<HTMLButtonElement | null>(null);
  const selectedDevice = instances?.find(
    (device) => device.instanceId === selectedId,
  );
  const summary = summarizeFleet(instances ?? []);
  const devices = selectDevices(instances ?? [], query, status, sort);
  const resetFilters = (): void => {
    setQuery("");
    setStatus("active");
  };

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PageHeader title="Clients" className="mb-0">
        <Button
          ref={refreshButton}
          variant="ghost"
          size="icon"
          disabled={loading}
          onClick={() => void load()}
          aria-label="Refresh devices"
          title="Refresh"
        >
          <RefreshCw className={cn(loading && "motion-safe:animate-spin")} />
        </Button>
        {Boolean(instances?.length) && (
          <AddClient
            cloudUrl={cloudUrl}
            manager={manager}
            onClose={() => void load()}
          />
        )}
      </PageHeader>
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm"
        >
          <div className="min-w-0 flex-1">
            <p className="text-destructive">{error}</p>
            {instances !== null ? (
              <p className="mt-1 text-muted-foreground">
                Showing the last known device status.
              </p>
            ) : null}
          </div>
          <Button
            variant="outline"
            disabled={loading}
            onClick={() => void load()}
          >
            Retry
          </Button>
        </div>
      ) : null}
      {instances?.length === 0 ? (
        <div className="cloud-empty">
          <Monitor aria-hidden="true" />
          <p>No clients yet.</p>
          <AddClient
            cloudUrl={cloudUrl}
            manager={manager}
            onClose={() => void load()}
          />
        </div>
      ) : (
        <>
          <FleetSummary
            instances={instances}
            selected={status}
            onSelect={(filter) => {
              setStatus(filter);
              setQuery("");
            }}
            stale={Boolean(error)}
          />
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
              <h2 className="text-sm font-semibold">
                Devices{" "}
                <span className="ml-1 text-sm font-normal tabular-nums text-muted-foreground">
                  {instances !== null ? devices.length : ""}
                </span>
              </h2>
              {updatedAt !== null ? (
                <p
                  className="text-xs text-muted-foreground"
                  title={formatTime(updatedAt)}
                >
                  {error ? "Last updated" : "Updated"}{" "}
                  {Date.now() / 1000 - updatedAt < 60
                    ? "just now"
                    : formatRelativeTime(updatedAt)}
                </p>
              ) : null}
            </div>
            {instances !== null ? (
              <div className="grid gap-2 border-b px-4 py-3">
                <div className="flex flex-wrap gap-2">
                  <SearchField
                    className="max-sm:basis-full"
                    label="Search devices"
                    value={query}
                    onChange={setQuery}
                  />
                  <Select
                    aria-label="Device status"
                    className="w-auto flex-1 basis-36 sm:flex-none sm:basis-auto"
                    value={status}
                    onChange={(event) =>
                      setStatus(event.target.value as DeviceFilter)
                    }
                  >
                    <option value="active">Active ({summary.active})</option>
                    <option value="online">Online ({summary.online})</option>
                    <option value="offline">Offline ({summary.offline})</option>
                    <option value="revoked">Revoked ({summary.revoked})</option>
                  </Select>
                </div>
                <ShowMore>
                  <label className="grid max-w-xs gap-2 text-sm font-medium">
                    Sort devices
                    <Select
                      value={sort}
                      onChange={(event) =>
                        setSort(event.target.value as DeviceSort)
                      }
                    >
                      <option value="status">Offline first</option>
                      <option value="name">Name</option>
                      <option value="last-seen">Last seen</option>
                      <option value="enrolled">Newest enrolled</option>
                    </Select>
                  </label>
                </ShowMore>
              </div>
            ) : null}
            {instances === null && loading ? (
              <LoadingState label="Loading devices…" />
            ) : instances === null ? (
              <div
                role="status"
                className="grid min-h-60 place-items-center p-6 text-sm text-muted-foreground"
              >
                Devices could not be loaded.
              </div>
            ) : devices.length === 0 ? (
              <div
                role="status"
                className="grid min-h-52 justify-items-center content-center gap-4 p-6 text-center"
              >
                <p className="text-sm text-muted-foreground">
                  {query.trim()
                    ? "No matching devices."
                    : `No ${status} devices.`}
                </p>
                {query || status !== "active" ? (
                  <Button variant="outline" onClick={resetFilters}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
            ) : (
              <DeviceList
                devices={devices}
                onSelect={(instanceId, trigger) => {
                  selectedTrigger.current = trigger;
                  setSelectedId(instanceId);
                }}
              />
            )}
          </Card>
        </>
      )}
      {selectedDevice ? (
        <DeviceDetails
          device={selectedDevice}
          manager={manager}
          members={members}
          onChanged={load}
          onClose={() => setSelectedId(null)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (selectedTrigger.current?.isConnected)
              selectedTrigger.current.focus();
            else refreshButton.current?.focus();
          }}
          onRevoked={async () => {
            await load();
            setSelectedId(null);
          }}
        />
      ) : null}
    </section>
  );
}
