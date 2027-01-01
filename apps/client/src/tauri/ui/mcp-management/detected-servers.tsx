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
import { FloatingNotification } from "@machdoch/media-studio/tauri/ui/components/ui/notification.js";
import type { DetectedServer } from "../../../core/mcp/integrations/detected.js";
import {
  integrationMcpUrl,
  PUREPORTAL_INTEGRATIONS,
  usesPairing,
} from "../../../core/mcp/integrations/presets.js";
import type { IntegrationRequest } from "./integration-deep-link";
import type {
  DetectedServersState,
  LanDetectedServer,
} from "./use-detected-servers";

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

const LanConnect = ({
  server,
  disabled,
  pending,
  onConnectIntegration,
  onPair,
  onCancelPairing,
}: {
  server: LanDetectedServer;
  disabled: boolean;
  pending: boolean;
  onConnectIntegration: (slug: string, origin: string) => void;
  onPair: (server: LanDetectedServer) => void;
  onCancelPairing: () => void;
}): JSX.Element | null => {
  if (pending)
    return (
      <Button size="xs" variant="outline" onClick={onCancelPairing}>
        Cancel
      </Button>
    );
  if (server.connect === null) return null;
  return (
    <Button
      size="xs"
      disabled={disabled}
      onClick={() =>
        server.connect === "pairing"
          ? onPair(server)
          : onConnectIntegration(server.slug, server.origin)
      }
    >
      Connect
    </Button>
  );
};

const requestedServer = (
  request: IntegrationRequest | null,
  servers: readonly DetectedServer[],
): LanDetectedServer | null => {
  const origin = request?.origin;
  const integration = PUREPORTAL_INTEGRATIONS.find(
    (candidate) =>
      candidate.app.slug === request?.slug && usesPairing(candidate),
  );
  if (
    !origin ||
    !integration ||
    servers.some(
      (server) => server.source === "lan" && server.origin === origin,
    )
  )
    return null;
  return {
    source: "lan",
    slug: integration.app.slug,
    name: integration.app.name,
    host: new URL(origin).host,
    origin,
    url: integrationMcpUrl(origin),
    connect: "pairing",
  };
};

const DetectedEntry = ({
  server,
  requested,
  disabled,
  pending,
  onConnectLocal,
  onConnectIntegration,
  onPair,
  onCancelPairing,
}: {
  server: DetectedServer;
  requested: boolean;
  disabled: boolean;
  pending: boolean;
  onConnectLocal: (server: LocalDetectedServer) => void;
  onConnectIntegration: (slug: string, origin: string) => void;
  onPair: (server: LanDetectedServer) => void;
  onCancelPairing: () => void;
}): JSX.Element => (
  <li
    data-requested={requested || undefined}
    className="flex min-w-0 items-center gap-3 rounded-lg border border-transparent px-3 py-2 data-requested:border-sky-500/30 data-requested:bg-sky-500/10"
  >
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
      {pending ? (
        <p role="status" className="truncate text-xs text-amber-200">
          Waiting for approval in {server.name}
        </p>
      ) : server.source === "lan" ? (
        <p className="truncate text-xs text-slate-500">{server.host}</p>
      ) : null}
    </div>
    {server.source === "local" ? (
      <LocalConnect
        server={server}
        disabled={disabled}
        onConnect={() => onConnectLocal(server)}
      />
    ) : (
      <LanConnect
        server={server}
        disabled={disabled}
        pending={pending}
        onConnectIntegration={onConnectIntegration}
        onPair={onPair}
        onCancelPairing={onCancelPairing}
      />
    )}
  </li>
);

export const DetectedServerList = ({
  state,
  request,
  disabled,
  onConnectIntegration,
}: {
  state: DetectedServersState;
  request: IntegrationRequest | null;
  disabled: boolean;
  onConnectIntegration: (slug: string, origin: string) => void;
}): JSX.Element | null => {
  const requested = requestedServer(request, state.servers);
  const servers = requested ? [requested, ...state.servers] : state.servers;
  const message = state.error ? (
    <FloatingNotification tone="error" onDismiss={state.dismissError}>
      {state.error}
    </FloatingNotification>
  ) : null;
  if (servers.length === 0) return message;
  return (
    <section aria-labelledby="detected-servers" className="grid gap-1">
      {message}
      <h2
        id="detected-servers"
        className="px-3 text-xs font-semibold tracking-wide text-slate-400 uppercase"
      >
        Detected
      </h2>
      <ul className="grid gap-0.5">
        {servers.map((server) => (
          <DetectedEntry
            key={server.source === "lan" ? server.origin : server.slug}
            server={server}
            requested={
              server.source === "lan" &&
              server.connect === "pairing" &&
              server.slug === request?.slug &&
              server.origin === request.origin
            }
            disabled={disabled || state.busySlug !== null}
            pending={
              server.source === "lan" && state.pairingOrigin === server.origin
            }
            onConnectLocal={(local) =>
              void state.connectLocal(local.slug, local.fingerprint)
            }
            onConnectIntegration={onConnectIntegration}
            onPair={(lan) => void state.pair(lan)}
            onCancelPairing={() => void state.cancelPairing()}
          />
        ))}
      </ul>
    </section>
  );
};
