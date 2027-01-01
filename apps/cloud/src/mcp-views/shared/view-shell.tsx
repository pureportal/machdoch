import type {
  App,
  McpUiHostContext,
} from "@modelcontextprotocol/ext-apps/react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./view.css";

export function mount(view: ReactNode): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("The view root element is missing");
  createRoot(root).render(view);
}

export function Pending({
  failed,
  message,
}: {
  failed: boolean;
  message: string;
}) {
  return (
    <main className="view">
      {failed ? (
        <p className="error pending" role="alert">
          {message}
        </p>
      ) : (
        <div
          className="pending skeleton"
          aria-busy="true"
          aria-label="Loading"
        />
      )}
    </main>
  );
}

export function BusyLabel({
  busy,
  idleText,
  busyText,
}: {
  busy: boolean;
  idleText: string;
  busyText: string;
}) {
  return (
    <span className="busy-label">
      <span aria-hidden={busy || undefined}>{idleText}</span>
      <span aria-hidden={!busy || undefined}>{busyText}</span>
    </span>
  );
}

export function FullscreenButton({
  app,
  context,
}: {
  app: App | null;
  context: McpUiHostContext;
}) {
  const available =
    context.availableDisplayModes?.includes("fullscreen") ?? false;
  if (!app || !available || context.displayMode === "fullscreen") return null;
  return (
    <button
      type="button"
      onClick={() => void app.requestDisplayMode({ mode: "fullscreen" })}
    >
      Expand
    </button>
  );
}

export function OpenButton({ app, url }: { app: App | null; url: string }) {
  return (
    <button type="button" onClick={() => void app?.openLink({ url })}>
      Open in machdoch.cloud
    </button>
  );
}

export function ErrorLine({ message }: { message: string }) {
  return (
    <p className="error error-line" role="alert">
      {message}
    </p>
  );
}
