import { handleAutomationWebhook } from "../automation/automation-api";
import type { CloudRuntime } from "../runtime";

const receiverPath = /^\/webhooks\/([^/]+)$/u;
const agentPath = /^\/integrations\/mcp\/([^/]+)$/u;

export function isIntegrationRoute(pathname: string): boolean {
  return (
    pathname === "/oauth/client.json" ||
    pathname === "/oauth/callback" ||
    receiverPath.test(pathname) ||
    agentPath.test(pathname)
  );
}

export async function handleIntegrationRoute(
  runtime: CloudRuntime,
  request: Request,
  clientAddress: string,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const integrations = runtime.integrations.service;
  if (pathname === "/oauth/client.json") return integrations.clientDocument();
  if (pathname === "/oauth/callback") {
    const session = await runtime.identity.session(request, {
      ip: clientAddress,
    });
    return integrations.callback(
      request,
      session && !session.mfaRequired ? session.actor : null,
    );
  }
  const receiver = receiverPath.exec(pathname)?.[1];
  if (receiver) return handleAutomationWebhook(runtime, request, receiver);
  const connectionId = agentPath.exec(pathname)?.[1];
  if (connectionId)
    return runtime.integrations.agents.serve(request, connectionId);
  return null;
}
