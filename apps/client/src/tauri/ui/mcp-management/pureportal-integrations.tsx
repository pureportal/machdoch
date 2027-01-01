import { useState, type JSX } from "react";
import { BusyLabel } from "@machdoch/product-ui/stable-label";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { Input } from "@machdoch/media-studio/tauri/ui/components/ui/input.js";
import { FloatingNotification } from "@machdoch/media-studio/tauri/ui/components/ui/notification.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";
import type { IntegrationState } from "../../../core/mcp/integrations/connections.js";
import type { RecipeState } from "../../../core/mcp/integrations/recipes.js";
import type { IntegrationRequest } from "./integration-deep-link";
import type { PurePortalIntegrations } from "./use-pureportal-integrations";

const IntegrationIcon = ({
  integration,
}: {
  integration: IntegrationState;
}): JSX.Element => {
  const origin = integration.origin ?? integration.defaultOrigin;
  const [failed, setFailed] = useState(false);
  return origin && !failed ? (
    <img
      src={`${origin}/icon.svg`}
      alt=""
      onError={() => setFailed(true)}
      className="size-8 shrink-0 rounded-lg"
    />
  ) : (
    <span
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-800 text-sm font-semibold text-slate-200"
    >
      {integration.name.charAt(0)}
    </span>
  );
};

const IntegrationEntry = ({
  integration,
  busy,
  disabled,
  request,
  onConnect,
  onDisconnect,
}: {
  integration: IntegrationState;
  busy: boolean;
  disabled: boolean;
  request: IntegrationRequest | undefined;
  onConnect: (origin?: string) => void;
  onDisconnect: () => void;
}): JSX.Element => {
  const connectable = !integration.pairing;
  const ownServerRequired = integration.defaultOrigin === null;
  const requestedOwnServer =
    request?.origin != null && request.origin !== integration.defaultOrigin;
  const [ownServer, setOwnServer] = useState(requestedOwnServer);
  const [domain, setDomain] = useState(
    requestedOwnServer ? (request?.origin ?? "") : "",
  );
  const domainVisible =
    connectable && !integration.connected && (ownServer || ownServerRequired);
  const [domainOffered, setDomainOffered] = useState(false);
  if (domainVisible && !domainOffered) setDomainOffered(true);
  const connectDisabled = disabled || (domainVisible && !domain.trim());

  return (
    <li
      data-requested={request !== undefined || undefined}
      className="grid gap-2 rounded-lg border border-transparent px-3 py-2 data-requested:border-sky-500/30 data-requested:bg-sky-500/10"
    >
      <div className="flex min-w-0 items-center gap-3">
        <IntegrationIcon integration={integration} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-slate-100">
            {integration.name}
          </p>
          <p className="truncate text-xs text-slate-500">
            {integration.connected && integration.origin
              ? new URL(integration.origin).host
              : integration.description}
          </p>
        </div>
        <div className="grid h-10 shrink-0 content-center justify-items-end">
          {integration.connected ? (
            integration.managed ? null : (
              <Button
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={onDisconnect}
              >
                <BusyLabel busy={busy} busyLabel="Disconnecting…">
                  Disconnect
                </BusyLabel>
              </Button>
            )
          ) : connectable ? (
            <Button
              size="xs"
              autoFocus={request !== undefined}
              disabled={connectDisabled}
              onClick={() =>
                onConnect(domainVisible ? domain.trim() : undefined)
              }
            >
              <BusyLabel busy={busy} busyLabel="Connecting…">
                Connect
              </BusyLabel>
            </Button>
          ) : null}
          {connectable &&
          !integration.connected &&
          !ownServerRequired &&
          !ownServer ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setOwnServer(true)}
              className="text-xs text-slate-500 hover:text-slate-300"
            >
              Use own server
            </button>
          ) : null}
        </div>
      </div>
      {domainVisible || domainOffered ? (
        <Input
          aria-label={`${integration.name} domain`}
          placeholder="example.com"
          value={domain}
          disabled={disabled}
          onChange={(event) => setDomain(event.target.value)}
          className={cn("h-8 text-sm", !domainVisible && "invisible")}
        />
      ) : null}
    </li>
  );
};

const RecipeEntry = ({
  recipe,
  busy,
  disabled,
  onEnable,
  onDisable,
}: {
  recipe: RecipeState;
  busy: boolean;
  disabled: boolean;
  onEnable: () => void;
  onDisable: () => void;
}): JSX.Element => (
  <li className="flex min-w-0 items-center gap-3 px-3 py-2">
    <p className="min-w-0 flex-1 truncate text-sm font-medium text-slate-100">
      {recipe.name}
    </p>
    {recipe.enabled ? (
      <Button
        size="xs"
        variant="outline"
        disabled={disabled}
        onClick={onDisable}
      >
        <BusyLabel busy={busy} busyLabel="Disabling…">
          Disable
        </BusyLabel>
      </Button>
    ) : (
      <Button size="xs" disabled={disabled} onClick={onEnable}>
        <BusyLabel busy={busy} busyLabel="Enabling…">
          Enable
        </BusyLabel>
      </Button>
    )}
  </li>
);

const SectionHeading = ({
  id,
  children,
}: {
  id: string;
  children: string;
}): JSX.Element => (
  <h2
    id={id}
    className="px-3 text-xs font-semibold tracking-wide text-slate-400 uppercase"
  >
    {children}
  </h2>
);

export const PurePortalIntegrationList = ({
  state,
  request,
}: {
  state: PurePortalIntegrations;
  request: IntegrationRequest | null;
}): JSX.Element | null => {
  const message = state.feedback ? (
    <FloatingNotification
      tone={state.feedback.tone}
      title={state.feedback.title}
      onDismiss={state.dismissMessages}
    >
      {state.feedback.text}
    </FloatingNotification>
  ) : state.loadError ? (
    <FloatingNotification tone="error" onDismiss={state.dismissMessages}>
      {state.loadError}
    </FloatingNotification>
  ) : null;
  const shown = state.integrations.filter(
    (integration) => !integration.pairing || integration.connected,
  );
  if (shown.length === 0) return message;
  return (
    <>
      {message}
      <section aria-labelledby="pureportal-integrations" className="grid gap-1">
        <SectionHeading id="pureportal-integrations">PurePortal</SectionHeading>
        <ul className="grid gap-0.5">
          {shown.map((integration) => (
            <IntegrationEntry
              key={`${integration.slug}:${request?.slug === integration.slug ? (request.origin ?? "default") : ""}`}
              integration={integration}
              busy={state.busyId === integration.slug}
              disabled={state.busyId !== null}
              request={request?.slug === integration.slug ? request : undefined}
              onConnect={(origin) =>
                void state.connect(integration.slug, origin)
              }
              onDisconnect={() => void state.disconnect(integration.slug)}
            />
          ))}
        </ul>
      </section>
      {state.recipes.length > 0 ? (
        <section aria-labelledby="pureportal-recipes" className="grid gap-1">
          <SectionHeading id="pureportal-recipes">Recipes</SectionHeading>
          <ul className="grid gap-0.5">
            {state.recipes.map((recipe) => (
              <RecipeEntry
                key={recipe.id}
                recipe={recipe}
                busy={state.busyId === recipe.id}
                disabled={state.busyId !== null}
                onEnable={() => void state.enableRecipe(recipe.id)}
                onDisable={() => void state.disableRecipe(recipe.id)}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
};
