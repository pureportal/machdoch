import { CircleAlert, WifiOff, type LucideIcon } from "lucide-react";

export function ProductNotice({
  icon: Icon = CircleAlert,
  message,
  action,
}: {
  icon?: LucideIcon;
  message: string;
  action: { label: string; onSelect: () => void };
}): React.ReactElement {
  return (
    <div className="m-product-notice" role="alert">
      <Icon aria-hidden="true" />
      <span>{message}</span>
      <button type="button" onClick={action.onSelect}>
        {action.label}
      </button>
    </div>
  );
}

export function ProductNotices({
  connectionError,
  commandError,
  onRetryConnection,
  onDismissCommandError,
}: {
  connectionError: string | null;
  commandError: string | null;
  onRetryConnection: () => void;
  onDismissCommandError: () => void;
}): React.ReactElement {
  return (
    <div className="m-product-notices">
      <div>
        {connectionError ? (
          <ProductNotice
            icon={WifiOff}
            message={connectionError}
            action={{ label: "Retry", onSelect: onRetryConnection }}
          />
        ) : null}
        {commandError ? (
          <ProductNotice
            message={commandError}
            action={{ label: "Dismiss", onSelect: onDismissCommandError }}
          />
        ) : null}
      </div>
    </div>
  );
}
