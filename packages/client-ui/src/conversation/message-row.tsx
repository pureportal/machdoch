import { Bot, Ellipsis, User, type LucideIcon } from "lucide-react";
import type { JSX, MouseEvent, ReactNode } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { openContextMenuAt } from "@machdoch/media-studio/tauri/ui/components/ui/context-action-menu.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";

export type MessageRole = "user" | "agent";

export interface MessageContainerProps {
  messageId: string;
  role: MessageRole;
  current: boolean;
  highlighted: boolean;
  dimmed: boolean;
  onElementChange: (messageId: string, element: HTMLDivElement | null) => void;
  children: ReactNode;
}

export const MessageContainer = ({
  messageId,
  role,
  current,
  highlighted,
  dimmed,
  onElementChange,
  children,
}: MessageContainerProps): JSX.Element => (
  <div
    ref={(element) => onElementChange(messageId, element)}
    aria-current={current ? "true" : undefined}
    data-message-id={messageId}
    data-message-role={role}
    className={cn(
      "app-message-container grid w-full grid-cols-[minmax(0,1fr)] gap-6 [contain-intrinsic-size:auto_180px] [content-visibility:auto]",
      highlighted && "app-message-container--navigation-highlight",
      dimmed && "opacity-40 transition-opacity",
    )}
  >
    {children}
  </div>
);

export const MessageRow = ({
  role,
  children,
}: {
  role: MessageRole;
  children: ReactNode;
}): JSX.Element => (
  <div
    className={cn(
      "app-message-row flex min-w-0 gap-4",
      role === "user" ? "flex-row-reverse" : "flex-row",
    )}
  >
    <div
      aria-hidden="true"
      className={cn(
        "app-message-avatar mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border select-none",
        role === "agent"
          ? "border-sky-500/20 bg-sky-500/10"
          : "border-emerald-500/20 bg-emerald-500/20",
      )}
    >
      {role === "agent" ? (
        <Bot className="h-5 w-5 text-sky-300" />
      ) : (
        <User className="h-5 w-5 text-emerald-100" />
      )}
    </div>
    <div
      className={cn(
        "app-message-stack flex min-w-0 flex-1 flex-col gap-3",
        role === "user" ? "items-end" : "items-start",
      )}
    >
      {children}
    </div>
  </div>
);

export interface MessageBubbleProps {
  role: MessageRole;
  editing?: boolean;
  editTarget?: boolean;
  originalPromptToggle?: ReactNode;
  actions?: ReactNode;
  onContextMenu?: ((event: MouseEvent<HTMLDivElement>) => void) | undefined;
  children: ReactNode;
}

export const MessageBubble = ({
  role,
  editing = false,
  editTarget = false,
  originalPromptToggle,
  actions,
  onContextMenu,
  children,
}: MessageBubbleProps): JSX.Element => (
  <div
    className={cn(
      "app-message-bubble relative flex max-w-[90%] min-w-0 items-start gap-2.5 overflow-hidden rounded-2xl px-4 py-3 text-sm leading-6 shadow-lg wrap-break-word pointer-coarse:flex-col pointer-coarse:items-stretch pointer-coarse:gap-1",
      role === "user"
        ? "app-user-message-bubble rounded-tr-md bg-slate-800 text-slate-100 shadow-slate-950/20"
        : "app-agent-message-bubble rounded-tl-sm border border-slate-800 bg-slate-900/80 text-slate-300 shadow-slate-950/30",
      originalPromptToggle && "pr-12 pointer-coarse:pr-14",
      editing && "w-full",
      editTarget &&
        "border border-sky-400/60 bg-sky-500/10 shadow-sky-950/35 ring-2 ring-sky-400/20",
    )}
    onContextMenu={onContextMenu}
  >
    <div className="min-w-0 flex-1">
      {originalPromptToggle}
      {children}
    </div>
    {actions}
  </div>
);

interface MessageActionGroupProps {
  touchOnly: boolean;
  children: ReactNode;
}

export const MessageBubbleActions = ({
  touchOnly,
  children,
}: MessageActionGroupProps): JSX.Element => (
  <div
    className={cn(
      "app-message-bubble-actions shrink-0 items-center gap-1 pointer-coarse:-mb-2 pointer-coarse:-ml-2.5 pointer-coarse:flex",
      touchOnly ? "hidden" : "flex",
    )}
  >
    {children}
  </div>
);

export const MessageActionBar = ({
  touchOnly,
  children,
}: MessageActionGroupProps): JSX.Element => (
  <div
    className={cn(
      "app-message-actions max-w-[90%] items-center pointer-coarse:-my-2 pointer-coarse:flex",
      touchOnly ? "hidden" : "flex",
    )}
  >
    {children}
  </div>
);

export const MessageActionButton = ({
  icon: Icon,
  label,
  disabled = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}): JSX.Element => (
  <Button
    type="button"
    variant="ghost"
    size="sm"
    disabled={disabled}
    onClick={onClick}
    className="h-6 gap-1 rounded-full px-2 text-[11px] text-slate-500 hover:bg-slate-800 hover:text-slate-100 pointer-coarse:text-xs"
  >
    <Icon className="size-3" />
    {label}
  </Button>
);

export const MessageMenuButton = (): JSX.Element => (
  <Button
    type="button"
    variant="ghost"
    size="icon"
    aria-label="Message actions"
    aria-haspopup="menu"
    onClick={(event) => {
      const bubble = event.currentTarget
        .closest(".app-message-container")
        ?.querySelector(".app-message-bubble");
      if (bubble) openContextMenuAt(bubble, event.currentTarget);
    }}
    className="hidden h-7 w-7 rounded-full text-slate-500 hover:bg-slate-800 hover:text-slate-100 pointer-coarse:inline-flex"
  >
    <Ellipsis className="size-4" />
  </Button>
);
