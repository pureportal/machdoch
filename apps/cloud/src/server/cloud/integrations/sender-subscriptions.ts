import { ToolUnavailableError, type HostSession } from "@pureportal/host";
import * as z from "zod";
import { CloudError } from "../access";
import type { CloudIntegrations } from "./cloud-integrations";
import { completedCall, resultText } from "./tool-results";

export const SUBSCRIPTION_TOOLS = [
  "create_webhook_subscription",
  "delete_webhook_subscription",
] as const;
const [CREATE_TOOL, DELETE_TOOL] = SUBSCRIPTION_TOOLS;

const createdSubscription = z.object({ id: z.string(), secret: z.string() });

export async function acceptAddedTools(
  session: HostSession,
  names: readonly string[],
): Promise<void> {
  const tools = await session.tools();
  const missing = names.filter(
    (name) => !tools.some((tool) => tool.tool.name === name),
  );
  if (missing.length)
    throw new CloudError(
      409,
      "integration_scope",
      `Allow ${session.connection.name} to do this in Integrations first.`,
    );
  const added = tools
    .filter((tool) => names.includes(tool.tool.name) && tool.pin === "added")
    .map((tool) => tool.tool.name);
  if (added.length) await session.acceptToolChanges(added);
}

export class CloudSenderSubscriptions {
  constructor(private readonly integrations: CloudIntegrations) {}

  async subscribe(
    connectionId: string,
    url: string,
    eventTypes: readonly string[],
  ): Promise<{ id: string; secret: string }> {
    return this.withSession(connectionId, url, async (session) => {
      await acceptAddedTools(session, SUBSCRIPTION_TOOLS);
      const result = await completedCall(session, CREATE_TOOL, {
        url,
        eventTypes: [...eventTypes],
      });
      if (result.isError)
        throw new CloudError(
          422,
          "subscription_failed",
          resultText(result, 500),
        );
      const created = createdSubscription.safeParse(result.structuredContent);
      if (!created.success)
        throw new CloudError(
          502,
          "subscription_failed",
          `${session.connection.name} did not return the new subscription.`,
        );
      return created.data;
    });
  }

  async unsubscribe(
    connectionId: string,
    subscriptionId: string,
  ): Promise<void> {
    await this.withSession(connectionId, null, async (session) => {
      const result = await completedCall(session, DELETE_TOOL, {
        id: subscriptionId,
      });
      const text = resultText(result, 500);
      if (result.isError && !/not.?found/iu.test(text))
        throw new CloudError(502, "unsubscribe_failed", text);
    });
  }

  private async withSession<T>(
    connectionId: string,
    confirmedUrl: string | null,
    work: (session: HostSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.integrations.host.open(connectionId, {
      elicit: async (request) =>
        confirmedUrl !== null &&
        request.message.includes(`url: ${confirmedUrl}`)
          ? { action: "accept", content: { confirm: true } }
          : { action: "decline" },
    });
    try {
      return await work(session);
    } catch (error) {
      if (error instanceof ToolUnavailableError)
        throw new CloudError(
          409,
          "integration_tool_changed",
          `${session.connection.name} changed its tools. Review them in Integrations.`,
        );
      throw error;
    } finally {
      await session.close();
    }
  }
}
