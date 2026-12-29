import type { ProductMessage, ProductSession } from "@machdoch/fleet-protocol";
import type { ProductCommandHandler } from "./product-runtime";

export interface RemoteConversationProps {
  messages: ProductMessage[];
  session: ProductSession;
  pending: boolean;
  onCommand: ProductCommandHandler;
  historyAvailable: boolean;
  onShareMessage?: ((messageId: string) => void) | undefined;
}
