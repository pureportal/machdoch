"use client";

import { LoadingState } from "@machdoch/product-ui/loading-state";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  api,
  call,
  type AuthorizationRequest,
  type ConnectionScope,
} from "@/api/client";
import { FormMessage } from "@/components/form-message";
import { StableText } from "@/components/stable-text";
import type { ConnectableOrganization } from "@/server/pureportal/organizations";
import { connectionTrust, scopeLabels } from "./connection-labels";

type ReadyRequest = Extract<AuthorizationRequest, { status: "ready" }>;

const decisionLabels = {
  mcp: {
    title: "Connect",
    deny: "Deny",
    allow: "Allow",
    pending: "Connecting…",
  },
  first_party: {
    title: "Sign in to",
    deny: "Cancel",
    allow: "Sign in",
    pending: "Signing in…",
  },
} satisfies Record<ReadyRequest["purpose"], Record<string, string>>;

export function ConnectConsent({
  requestId,
  organizations,
}: {
  requestId: string;
  organizations: ConnectableOrganization[];
}) {
  const [request, setRequest] = useState<AuthorizationRequest | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void call(
      api.GET("/authorization-requests/{requestId}", {
        params: { path: { requestId } },
        signal: controller.signal,
      }),
    )
      .then((value) => {
        if (value.status === "redirect") location.replace(value.location);
        else setRequest(value);
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [requestId]);
  const message =
    error ||
    (request?.status === "invalid" ? request.message : "") ||
    (request?.status === "ready" && !organizations.length
      ? "Your role does not allow connecting apps."
      : "");
  if (message)
    return (
      <p role="alert" className="cloud-error">
        {message}
      </p>
    );
  if (request?.status !== "ready") return <LoadingState label="Loading…" />;
  return (
    <Decision
      requestId={requestId}
      request={request}
      organizations={organizations}
    />
  );
}

function Decision({
  requestId,
  request,
  organizations,
}: {
  requestId: string;
  request: ReadyRequest;
  organizations: ConnectableOrganization[];
}) {
  const firstParty = request.purpose === "first_party";
  const labels = decisionLabels[request.purpose];
  const [scopes, setScopes] = useState<ConnectionScope[]>(request.scopes);
  const [organizationId, setOrganizationId] = useState(organizations[0]!.id);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function decide(decision: "allow" | "deny") {
    setPending(true);
    setError("");
    try {
      const { location: target } = await call(
        api.POST("/authorization-requests/{requestId}/decide", {
          params: { path: { requestId } },
          body: firstParty
            ? { decision, tenantId: organizationId }
            : { decision, scopes, tenantId: organizationId },
        }),
      );
      location.replace(target);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Connection failed. Reconnect from the app.",
      );
      setPending(false);
    }
  }
  const trust = connectionTrust(request.trust);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void decide("allow");
      }}
    >
      {request.logoUri && (
        <img src={request.logoUri} alt="" width={48} height={48} />
      )}
      <h1>
        {labels.title} {request.clientName}
      </h1>
      {trust && <p>{trust}</p>}
      {organizations.length > 1 && (
        <label>
          Organization
          <select
            value={organizationId}
            disabled={pending}
            onChange={(event) => setOrganizationId(event.target.value)}
          >
            {organizations.map((organization) => (
              <option key={organization.id} value={organization.id}>
                {organization.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!firstParty && (
        <fieldset disabled={pending} className="cloud-consent-scopes">
          <legend>Allow access</legend>
          {request.scopes.map((scope) => (
            <label key={scope}>
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                disabled={scope === "mcp:read"}
                onChange={(event) =>
                  setScopes(
                    event.target.checked
                      ? [...scopes, scope]
                      : scopes.filter((item) => item !== scope),
                  )
                }
              />
              {scopeLabels[scope]}
            </label>
          ))}
        </fieldset>
      )}
      <FormMessage className="-mt-1 min-h-[2lh]">{error}</FormMessage>
      <div className="cloud-editor-actions">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => void decide("deny")}
        >
          {labels.deny}
        </Button>
        <Button type="submit" disabled={pending}>
          <StableText
            value={pending ? labels.pending : labels.allow}
            options={[labels.allow, labels.pending]}
          />
        </Button>
      </div>
    </form>
  );
}
