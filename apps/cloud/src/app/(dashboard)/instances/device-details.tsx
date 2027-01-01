"use client";

import { BrainCircuit, Download, ExternalLink, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "@machdoch/product-ui/fleet-api";
import { ConfirmButton } from "@/components/confirm-button";
import { CopyField } from "@/components/copy-field";
import { ShowMore } from "@/components/show-more";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatTime } from "@/lib/format";
import { versionWarning } from "@/lib/product-version";
import { cn } from "@/lib/utils";
import { AgentAccessField, type ClientMember } from "./agent-access-field";
import { clientOwner, type FleetInstance } from "./fleet-overview";

export function DeviceDetails({
  device,
  manager,
  members,
  onClose,
  onChanged,
  onRevoked,
  onCloseAutoFocus,
}: {
  device: FleetInstance;
  manager: boolean;
  members: ClientMember[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  onRevoked: () => Promise<void>;
  onCloseAutoFocus: (event: Event) => void;
}): React.ReactElement {
  const signOut = device.mine && !manager;
  const warning = versionWarning(device.versionStatus, device.managerVersion);
  const [update, setUpdate] = useState<{
    status: "current" | "installing";
    version: string;
  } | null>(null);
  const updatable = manager && device.remoteUpdate;
  const updateInstalled =
    update?.status === "installing" &&
    device.productVersion === update.version;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="grid justify-items-start gap-2">
          <DialogTitle>{device.displayName}</DialogTitle>
          <Badge variant={device.status}>{device.status}</Badge>
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm">
          <dt className="text-muted-foreground">Owner</dt>
          <dd>{clientOwner(device)}</dd>
          <dt className="text-muted-foreground">Version</dt>
          <dd>v{device.productVersion}</dd>
          <dt className="text-muted-foreground">Enrolled</dt>
          <dd>{formatTime(device.enrolledAt)}</dd>
          <dt className="text-muted-foreground">Last seen</dt>
          <dd>
            {device.status === "online"
              ? "Now"
              : device.lastSeenAt === null
                ? "Never connected"
                : formatTime(device.lastSeenAt)}
          </dd>
        </dl>
        {updatable || warning ? (
          <p
            role="status"
            className={cn(
              "min-h-[1lh] text-sm",
              update ? "text-muted-foreground" : "text-destructive",
            )}
          >
            {update
              ? updateInstalled
                ? `Updated to v${update.version}.`
                : update.status === "installing"
                  ? `Updating to v${update.version}.`
                  : `v${update.version} is the latest version.`
              : warning}
          </p>
        ) : null}
        {manager && !device.ownerUserId && device.status !== "revoked" ? (
          <AgentAccessField
            device={device}
            members={members}
            onSaved={onChanged}
          />
        ) : null}
        <ShowMore>
          <CopyField label="Device ID" value={device.instanceId} monospace />
        </ShowMore>
        <DialogFooter>
          {device.status !== "revoked" && (manager || device.mine) ? (
            <ConfirmButton
              trigger={
                <Button variant="ghost" className="mr-auto text-destructive">
                  <Trash2 />
                  {signOut ? "Sign out" : "Revoke device"}
                </Button>
              }
              title={
                signOut
                  ? `Sign out ${device.displayName}?`
                  : `Revoke ${device.displayName}?`
              }
              description="The device disconnects from machdoch.cloud. Sign in again on the device to reconnect."
              actionLabel={signOut ? "Sign out" : "Revoke device"}
              onConfirm={async () => {
                await api(
                  `/api/instances/${encodeURIComponent(device.instanceId)}`,
                  { method: "DELETE" },
                );
                await onRevoked();
              }}
            />
          ) : null}
          {updatable ? (
            <ConfirmButton
              trigger={
                <Button
                  variant="outline"
                  disabled={
                    device.status !== "online" ||
                    (update?.status === "installing" && !updateInstalled)
                  }
                >
                  <Download />
                  Update
                </Button>
              }
              title={`Update ${device.displayName}?`}
              description="Machdoch restarts on this device to finish the update."
              actionLabel="Update"
              destructive={false}
              onConfirm={async () => {
                setUpdate(
                  await api<{
                    status: "current" | "installing";
                    version: string;
                  }>(
                    `/api/instances/${encodeURIComponent(device.instanceId)}/update`,
                    { method: "POST" },
                  ),
                );
              }}
            />
          ) : null}
          {manager ? (
            <Button variant="outline" asChild>
              <a
                href={`/cloud/activity?client=${encodeURIComponent(device.instanceId)}`}
              >
                <BrainCircuit />
                Activity
              </a>
            </Button>
          ) : null}
          {device.status === "online" && device.usable ? (
            <Button asChild>
              <a href={`/instances/${encodeURIComponent(device.instanceId)}`}>
                <ExternalLink />
                Open device
              </a>
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
