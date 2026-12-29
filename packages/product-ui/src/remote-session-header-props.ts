import type { ProductSession } from "@machdoch/fleet-protocol";
import type { ProductCommandHandler } from "./product-runtime";

export interface RemoteSessionHeaderProps {
  session: ProductSession;
  pending: boolean;
  onCommand: ProductCommandHandler;
  onOpenSessions?: (() => void) | undefined;
}
