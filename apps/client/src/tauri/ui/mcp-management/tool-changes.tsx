import type { JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { FloatingNotification } from "@machdoch/media-studio/tauri/ui/components/ui/notification.js";
import type {
  McpToolChange,
  McpToolChangeField,
} from "../../../core/mcp/tool-pins.js";
import type { ToolChangesState } from "./use-tool-changes";

const FIELD_LABELS: Record<McpToolChangeField, string> = {
  title: "Title",
  description: "Description",
  inputSchema: "Input schema",
  outputSchema: "Output schema",
  annotations: "Annotations",
  taskSupport: "Task support",
  ui: "App view",
};

const KIND_LABELS: Record<McpToolChange["kind"], string> = {
  added: "New",
  changed: "Changed",
  removed: "Removed",
};

const formatValue = (value: unknown): string =>
  value === null
    ? "–"
    : typeof value === "string"
      ? value
      : JSON.stringify(value, null, 2);

const Value = ({
  label,
  value,
}: {
  label?: string;
  value: unknown;
}): JSX.Element => (
  <figure className="grid min-w-0 gap-1">
    {label ? (
      <figcaption className="text-xs text-slate-500">{label}</figcaption>
    ) : null}
    <pre className="max-h-60 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-2 text-xs leading-5 whitespace-pre-wrap break-words text-slate-200">
      {formatValue(value)}
    </pre>
  </figure>
);

const FieldChange = ({
  field,
  change,
}: {
  field: McpToolChangeField;
  change: McpToolChange;
}): JSX.Element => (
  <section aria-label={FIELD_LABELS[field]} className="grid gap-1">
    <h4 className="text-xs font-medium text-slate-400">
      {FIELD_LABELS[field]}
    </h4>
    {change.before ? (
      <div className="grid gap-2 md:grid-cols-2">
        <Value label="Before" value={change.before[field]} />
        <Value label="After" value={change.after?.[field] ?? null} />
      </div>
    ) : (
      <Value value={change.after?.[field] ?? null} />
    )}
  </section>
);

const ToolChangeEntry = ({
  serverId,
  serverTitle,
  change,
  disabled,
  onApprove,
  onKeepDisabled,
}: {
  serverId: string;
  serverTitle: string;
  change: McpToolChange;
  disabled: boolean;
  onApprove: (serverId: string, change: McpToolChange) => void;
  onKeepDisabled: (serverId: string, change: McpToolChange) => void;
}): JSX.Element => (
  <li
    aria-label={`${serverTitle} ${change.name}`}
    className="grid gap-3 rounded-lg border border-slate-800 px-3 py-3"
  >
    <div className="flex min-w-0 items-center gap-3">
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-medium text-slate-100">
          {serverTitle} <span className="font-mono">{change.name}</span>
        </h3>
        <p className="text-xs text-slate-500">
          {change.declined ? "Disabled" : KIND_LABELS[change.kind]}
        </p>
      </div>
      {change.kind !== "removed" && !change.declined ? (
        <Button
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => onKeepDisabled(serverId, change)}
        >
          Keep disabled
        </Button>
      ) : null}
      <Button
        size="xs"
        disabled={disabled}
        onClick={() => onApprove(serverId, change)}
      >
        Approve
      </Button>
    </div>
    {change.fields.map((field) => (
      <FieldChange key={field} field={field} change={change} />
    ))}
  </li>
);

export const ToolChangeList = ({
  state,
}: {
  state: ToolChangesState;
}): JSX.Element | null => {
  const message = state.error ? (
    <FloatingNotification tone="error" onDismiss={state.dismissError}>
      {state.error}
    </FloatingNotification>
  ) : null;
  if (state.servers.length === 0) return message;
  return (
    <section aria-labelledby="tool-changes" className="grid gap-1">
      {message}
      <h2
        id="tool-changes"
        className="px-3 text-xs font-semibold tracking-wide text-slate-400 uppercase"
      >
        Tool changes
      </h2>
      <ul className="grid gap-2">
        {state.servers.flatMap((server) =>
          server.changes.map((change) => (
            <ToolChangeEntry
              key={`${server.serverId}:${change.name}`}
              serverId={server.serverId}
              serverTitle={server.serverTitle}
              change={change}
              disabled={state.busy}
              onApprove={(serverId, approved) =>
                void state.approve(serverId, approved)
              }
              onKeepDisabled={(serverId, declined) =>
                void state.keepDisabled(serverId, declined)
              }
            />
          )),
        )}
      </ul>
    </section>
  );
};
