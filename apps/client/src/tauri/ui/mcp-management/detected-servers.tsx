import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@machdoch/media-studio/tauri/ui/components/ui/dialog.js";
import type { DetectedServer } from "../../../core/mcp/integrations/detected.js";
import type { DetectedServersState } from "./use-detected-servers";

type LocalDetectedServer = Extract<DetectedServer, { source: "local" }>;

const commandLine = (command: string, args: readonly string[]): string =>
  [command, ...args]
    .map((part) =>
      /[\s"]/u.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part,
    )
    .join(" ");

const LocalConnect = ({
  server,
  disabled,
  onConnect,
}: {
  server: LocalDetectedServer;
  disabled: boolean;
  onConnect: () => void;
}): JSX.Element => {
  if ("url" in server.server)
    return (
      <Button size="xs" disabled={disabled} onClick={onConnect}>
        Connect
      </Button>
    );
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="xs" disabled={disabled}>
          Connect
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="w-[min(34rem,calc(100vw-2rem))] max-w-none gap-4 border-slate-800 bg-slate-950 text-slate-100 sm:max-w-none"
      >
        <DialogHeader>
          <DialogTitle>Connect {server.name}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-2 text-sm text-slate-300">
          <p>Machdoch will run:</p>
          <code className="block rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs break-all text-slate-100">
            {commandLine(server.server.command, server.server.args)}
          </code>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button onClick={onConnect}>Connect</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const DetectedEntry = ({
  server,
  disabled,
  onConnectLocal,
  onConnectIntegration,
}: {
  server: DetectedServer;
  disabled: boolean;
  onConnectLocal: (server: LocalDetectedServer) => void;
  onConnectIntegration: (slug: string, origin: string) => void;
}): JSX.Element => (
  <li className="flex min-w-0 items-center gap-3 px-3 py-2">
    <span
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-800 text-sm font-semibold text-slate-200"
    >
      {server.name.charAt(0)}
    </span>
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-medium text-slate-100">
        {server.name}
      </p>
      {server.source === "lan" ? (
        <p className="truncate text-xs text-slate-500">{server.host}</p>
      ) : null}
    </div>
    {server.source === "local" ? (
      <LocalConnect
        server={server}
        disabled={disabled}
        onConnect={() => onConnectLocal(server)}
      />
    ) : server.integration ? (
      <Button
        size="xs"
        disabled={disabled}
        onClick={() => onConnectIntegration(server.slug, server.origin)}
      >
        Connect
      </Button>
    ) : null}
  </li>
);

export const DetectedServerList = ({
  state,
  disabled,
  onConnectIntegration,
}: {
  state: DetectedServersState;
  disabled: boolean;
  onConnectIntegration: (slug: string, origin: string) => void;
}): JSX.Element | null => {
  if (state.servers.length === 0 && !state.error) return null;
  return (
    <section aria-labelledby="detected-servers" className="grid gap-1">
      <h2
        id="detected-servers"
        className="px-3 text-xs font-semibold tracking-wide text-slate-400 uppercase"
      >
        Detected
      </h2>
      <ul className="grid gap-0.5">
        {state.servers.map((server) => (
          <DetectedEntry
            key={server.source === "lan" ? server.origin : server.slug}
            server={server}
            disabled={disabled || state.busySlug !== null}
            onConnectLocal={(local) =>
              void state.connectLocal(local.slug, local.fingerprint)
            }
            onConnectIntegration={onConnectIntegration}
          />
        ))}
      </ul>
      {state.error ? (
        <p role="alert" className="px-3 text-xs text-rose-300">
          {state.error}
        </p>
      ) : null}
    </section>
  );
};
