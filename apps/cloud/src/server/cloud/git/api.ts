import { randomBytes } from "node:crypto";
import { z } from "zod";
import { cloudId, type CloudActor } from "../../../lib/cloud-contract";
import {
  gitProviderSchema,
  maximumGitWebhookBytes,
} from "../../../lib/cloud-git-contract";
import type { GitProvider } from "../../../lib/git-providers";
import { CloudError } from "../access";
import { readBody, readRawBody } from "../request-body";
import type { CloudRuntime } from "../runtime";

const webhookHeaders: Record<
  GitProvider,
  { event: string; delivery: string; signature: string }
> = {
  github: {
    event: "x-github-event",
    delivery: "x-github-delivery",
    signature: "x-hub-signature-256",
  },
  gitlab: {
    event: "x-gitlab-event",
    delivery: "x-gitlab-event-uuid",
    signature: "x-gitlab-token",
  },
};

export async function handleGitWebhook(
  runtime: CloudRuntime,
  request: Request,
  providerName: string,
  webhookId: string,
): Promise<Response> {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const provider = gitProviderSchema.parse(providerName);
  const names = webhookHeaders[provider];
  const event = request.headers.get(names.event) ?? "";
  const delivery = request.headers.get(names.delivery) ?? "";
  const signature = request.headers.get(names.signature) ?? "";
  if (!event || !delivery || delivery.length > 100 || !signature)
    throw new CloudError(400, "git_headers", "Webhook headers are missing.");
  await runtime.git.webhooks.receive(
    provider,
    cloudId.parse(webhookId),
    { event, delivery, signature },
    await readRawBody(request, maximumGitWebhookBytes),
  );
  return new Response(null, { status: 204 });
}

const oauthErrors: Record<string, string> = {
  git_oauth_state: "expired",
  git_account_taken: "taken",
};

const appSetupErrors: Record<string, string> = {
  git_app_setup: "app_expired",
  git_connection_exists: "app_exists",
};

function settingsRedirect(
  runtime: CloudRuntime,
  params: Record<string, string>,
): Response {
  const target = new URL("/cloud/settings/integrations", runtime.origin);
  for (const [key, value] of Object.entries(params))
    target.searchParams.set(key, value);
  return new Response(null, {
    status: 303,
    headers: { Location: target.href },
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function registrationPage(registration: {
  action: string;
  manifest: string;
}): Response {
  const nonce = randomBytes(16).toString("base64");
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect GitHub</title><form method="post" action="${escapeHtml(registration.action)}"><input type="hidden" name="manifest" value="${escapeHtml(registration.manifest)}"><button type="submit">Continue on GitHub</button></form><script nonce="${nonce}">document.forms[0].submit();</script>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; form-action ${new URL(registration.action).origin}; base-uri 'none'; frame-ancestors 'none'`,
      },
    },
  );
}

export async function handleGitHubAppCallback(
  runtime: CloudRuntime,
  request: Request,
  step: string,
): Promise<Response> {
  if (request.method !== "GET")
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const query = new URL(request.url).searchParams;
  const state = query.get("state") ?? "";
  const code = query.get("code") ?? "";
  const installation = Number(query.get("installation_id"));
  const valid =
    state.length > 0 &&
    state.length <= 100 &&
    (step === "start" ||
      (step === "created"
        ? code.length > 0 && code.length <= 500
        : Number.isSafeInteger(installation) && installation > 0));
  if (!valid)
    return settingsRedirect(
      runtime,
      step === "installed" && !state ? {} : { gitError: "app_denied" },
    );
  try {
    if (step === "start")
      return registrationPage(await runtime.git.apps.registration(state));
    if (step === "created")
      return new Response(null, {
        status: 303,
        headers: { Location: await runtime.git.apps.created(code, state) },
      });
    return settingsRedirect(runtime, {
      gitConnected: await runtime.git.apps.installed(installation, state),
    });
  } catch (error) {
    if (!(error instanceof CloudError)) throw error;
    return settingsRedirect(runtime, {
      gitError: appSetupErrors[error.code] ?? "app_failed",
    });
  }
}

export async function handleGitOAuthCallback(
  runtime: CloudRuntime,
  request: Request,
  providerName: string,
): Promise<Response> {
  if (request.method !== "GET")
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const provider = gitProviderSchema.parse(providerName);
  const query = new URL(request.url).searchParams;
  const code = query.get("code");
  const state = query.get("state");
  const target = new URL("/cloud/settings/connected-accounts", runtime.origin);
  if (!code || !state || code.length > 500 || state.length > 100)
    target.searchParams.set("gitError", "denied");
  else
    try {
      await runtime.git.oauth.complete(provider, code, state);
    } catch (error) {
      if (!(error instanceof CloudError)) throw error;
      target.searchParams.set("gitError", oauthErrors[error.code] ?? "failed");
    }
  return new Response(null, {
    status: 303,
    headers: { Location: target.href },
  });
}

export function isGitHubSignInRoute(path: string[]): boolean {
  return (
    path[0] === "git" &&
    path[1] === "accounts" &&
    path[2] === "github" &&
    path[3] === "sign-in" &&
    path.length <= 5
  );
}

export async function handleGitHubSignIn(
  runtime: CloudRuntime,
  request: Request,
  actor: CloudActor,
  path: string[],
): Promise<Response> {
  const signIn = runtime.git.gitHubSignIn;
  const route = `${request.method} ${path.slice(4).join("/")}`;
  if (route === "GET ") return Response.json(await signIn.get(actor));
  if (route !== "POST " && route !== "POST cancel")
    throw new CloudError(404, "not_found", "This endpoint does not exist.");
  await readBody(request, z.strictObject({}));
  return Response.json(
    route === "POST " ? await signIn.start(actor) : await signIn.cancel(actor),
  );
}
