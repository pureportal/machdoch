import { ArrowLeft, LoaderCircle, RefreshCw, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { MachdochLogo } from "./machdoch-logo";

export type ProductConnection = "connected" | "connecting" | "disconnected";

export interface QuickChatControl {
  active: boolean;
  running: boolean;
  unread: boolean;
  disabled: boolean;
  onOpen: () => void;
}

const connectionLabels: Record<ProductConnection, string> = {
  connected: "Connected",
  connecting: "Connecting",
  disconnected: "Disconnected",
};

function QuickChatButton({
  active,
  running,
  unread,
  disabled,
  onOpen,
}: QuickChatControl): React.ReactElement {
  const label = running
    ? "Quick Chat, working"
    : unread
      ? "Quick Chat, new reply"
      : "Quick Chat";
  return (
    <button
      type="button"
      className="m-product-icon-button m-product-quick-chat-button"
      data-active={active}
      data-unread={unread || undefined}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onOpen}
    >
      {running ? (
        <LoaderCircle className="m-product-spin" aria-hidden="true" />
      ) : (
        <Sparkles aria-hidden="true" />
      )}
      <span>Quick Chat</span>
    </button>
  );
}

export function ProductTopbar({
  navigation,
  instanceName,
  connection,
  quickChat,
  updating,
  onRefresh,
}: {
  navigation: ReactNode;
  instanceName: string;
  connection: ProductConnection;
  quickChat: QuickChatControl | null;
  updating: boolean;
  onRefresh: () => void;
}): React.ReactElement {
  return (
    <header className="m-product-topbar">
      <a href="/instances" className="m-product-back" aria-label="Instances">
        <ArrowLeft aria-hidden="true" />
      </a>
      {navigation}
      <div className="m-product-brand" aria-label="Machdoch">
        <MachdochLogo />
        <span>Machdoch</span>
      </div>
      <div className="m-product-topbar-divider" />
      <div className="m-product-instance">
        <strong title={instanceName}>{instanceName}</strong>
        <span data-connected={connection === "connected"} role="status">
          {connectionLabels[connection]}
        </span>
      </div>
      <div className="m-product-topbar-actions">
        {quickChat ? <QuickChatButton {...quickChat} /> : null}
        <button
          type="button"
          className="m-product-icon-button"
          aria-label="Refresh"
          aria-busy={updating}
          onClick={onRefresh}
        >
          {updating ? (
            <LoaderCircle className="m-product-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}
