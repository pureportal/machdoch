import { MoreHorizontal, PanelLeft, type LucideIcon } from "lucide-react";
import { useState, type ComponentProps, type JSX, type ReactNode } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { Input } from "@machdoch/media-studio/tauri/ui/components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@machdoch/media-studio/tauri/ui/components/ui/popover.js";
import { cn } from "@machdoch/media-studio/tauri/ui/lib/utils.js";

export interface SessionHeaderAction {
  label: string;
  icon: LucideIcon;
  buttonText?: string;
  pressed?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface SessionHeaderLayoutProps {
  heading: ReactNode;
  tools?: ReactNode;
  tagsInput?: ReactNode;
  actions: readonly SessionHeaderAction[];
  onOpenSessions?: (() => void) | undefined;
}

export const SessionTitleHeading = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <h1 className="app-session-title-heading truncate text-[15px] font-semibold text-white">
    {children}
  </h1>
);

export const SessionTitleInput = (
  props: ComponentProps<typeof Input>,
): JSX.Element => (
  <Input
    autoFocus
    aria-label="Session title"
    className="app-session-rename-input h-8 w-full max-w-md rounded-lg border-(--app-border) bg-(--app-bg) px-2.5 text-sm text-(--app-text) md:text-sm"
    {...props}
  />
);

export const SessionTagsInput = (
  props: ComponentProps<typeof Input>,
): JSX.Element => (
  <Input
    aria-label="Session tags"
    placeholder="Tags"
    className="app-session-tags-input h-7 w-28 min-w-14 shrink rounded-lg border-(--app-border) bg-(--app-bg) px-2 text-[11px] text-(--app-text) placeholder:text-(--app-text-faint) md:text-[11px]"
    {...props}
  />
);

const InlineAction = ({
  action: {
    label,
    icon: Icon,
    buttonText,
    pressed,
    destructive,
    disabled,
    onSelect,
  },
}: {
  action: SessionHeaderAction;
}): JSX.Element => (
  <Button
    type="button"
    variant="ghost"
    size={buttonText ? "sm" : "icon"}
    aria-label={label}
    aria-pressed={pressed}
    {...(buttonText ? {} : { tooltip: label })}
    disabled={disabled}
    onClick={onSelect}
    className={cn(
      "h-7 rounded-lg text-slate-400 hover:bg-slate-900 hover:text-slate-100",
      buttonText
        ? "px-2 text-[11px] disabled:text-slate-700 disabled:opacity-100"
        : "w-7",
      pressed && "text-amber-200 hover:text-amber-100",
      destructive && "hover:bg-rose-500/10 hover:text-rose-200",
    )}
  >
    {buttonText}
    <Icon className="h-4 w-4" />
  </Button>
);

const SessionActionsPopover = ({
  tools,
  tagsInput,
  actions,
}: Pick<
  SessionHeaderLayoutProps,
  "tools" | "tagsInput" | "actions"
>): JSX.Element => {
  const [open, setOpen] = useState(false);
  const changeOpen = (nextOpen: boolean): void => {
    if (!nextOpen && document.activeElement instanceof HTMLInputElement)
      document.activeElement.blur();
    setOpen(nextOpen);
  };

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Session actions"
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Session actions"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (document.activeElement !== document.body) event.preventDefault();
        }}
        className="app-session-actions-popover grid w-[min(20rem,calc(100vw-1rem))] gap-2 p-2"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
          {tagsInput}
          {tools ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden">
              {tools}
            </div>
          ) : null}
        </div>
        <div className="grid">
          {actions.map(
            ({ label, icon: Icon, destructive, disabled, onSelect }) => (
              <button
                key={label}
                type="button"
                disabled={disabled}
                data-variant={destructive ? "destructive" : undefined}
                onClick={() => {
                  changeOpen(false);
                  onSelect();
                }}
                className="app-menu-item"
              >
                <Icon aria-hidden="true" />
                {label}
              </button>
            ),
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};

export const SessionHeaderLayout = ({
  heading,
  tools,
  tagsInput,
  actions,
  onOpenSessions,
}: SessionHeaderLayoutProps): JSX.Element => (
  <header className="app-session-header flex min-h-12 shrink-0 items-center justify-between gap-4 border-b border-slate-900 bg-slate-950/60 px-5 py-1.5 backdrop-blur-md">
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {onOpenSessions ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Open sessions"
          onClick={onOpenSessions}
        >
          <PanelLeft className="size-4" />
        </Button>
      ) : null}
      {heading}
    </div>
    {onOpenSessions ? (
      <SessionActionsPopover
        tools={tools}
        tagsInput={tagsInput}
        actions={actions}
      />
    ) : (
      <div className="flex min-w-0 shrink items-center justify-end gap-1.5">
        {tools}
        {tagsInput}
        {actions.map((action) => (
          <InlineAction key={action.label} action={action} />
        ))}
      </div>
    )}
  </header>
);
