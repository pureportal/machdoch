import type { JSX, ReactNode } from "react";
import { AppNotification } from "@machdoch/media-studio/tauri/ui/components/ui/notification.js";
import type { AppNotificationTone } from "@machdoch/media-studio/tauri/ui/components/ui/notification-lifecycle.js";

export const ComposerNotification = ({
  tone = "error",
  title,
  onDismiss,
  children,
}: {
  tone?: AppNotificationTone;
  title?: string | undefined;
  onDismiss?: (() => void) | undefined;
  children: ReactNode;
}): JSX.Element => (
  <div className="pointer-events-none absolute bottom-[calc(100%+0.75rem)] right-0 z-30 flex w-full justify-end">
    <AppNotification
      tone={tone}
      title={title}
      presentation="floating"
      dismissAfterMs={null}
      {...(onDismiss ? { onDismiss } : {})}
      className="app-session-notification pointer-events-auto max-w-md animate-in fade-in-0 slide-in-from-bottom-2"
    >
      {children}
    </AppNotification>
  </div>
);
