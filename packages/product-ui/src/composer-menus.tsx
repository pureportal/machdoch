import type { ProductSession, ProductShell } from "@machdoch/fleet-protocol";
import { Check } from "lucide-react";
import {
  DropdownIcon,
  WorkspaceDefaultIcon,
  WorkspaceIcon,
  type ComposerIconProps,
} from "./composer-icons";
import { DropdownMenu } from "radix-ui";
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from "react";
import { MessageRow } from "./message-row";
import type { ProductCommandHandler } from "./product-runtime";
import { ProductModal } from "./product-modal";

export interface OptionMenuItem {
  value: string;
  label: string;
  description: string;
  icon: ComponentType<ComposerIconProps>;
  disabled?: boolean;
  disabledReason?: string | null;
}

function ComposerMenu({
  label,
  className,
  contentClassName,
  disabled,
  disabledReason,
  trigger,
  children,
}: {
  label: string;
  className: string;
  contentClassName: string;
  disabled: boolean;
  disabledReason?: string | null;
  trigger: ReactElement;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const mount = useCallback((element: HTMLDivElement | null) => {
    setContainer(element?.closest<HTMLElement>(".machdoch-product") ?? null);
  }, []);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <DropdownMenu.Root open={open && !disabled} onOpenChange={setOpen}>
      <div
        ref={mount}
        className={className}
        role={disabled && disabledReason ? "group" : undefined}
        title={disabledReason ?? undefined}
        tabIndex={disabled && disabledReason ? 0 : undefined}
        aria-label={
          disabled && disabledReason ? `${label}: ${disabledReason}` : undefined
        }
      >
        <DropdownMenu.Trigger asChild disabled={disabled}>
          {trigger}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal container={container}>
          <DropdownMenu.Content
            className={contentClassName}
            aria-label={label}
            aria-labelledby={undefined}
            side="top"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            loop
          >
            {children}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </div>
    </DropdownMenu.Root>
  );
}

export function OptionMenu({
  label,
  activeValue,
  activeLabel,
  activeIcon: ActiveIcon,
  active,
  usingDefault = false,
  options,
  disabled,
  disabledReason,
  onSelect,
}: {
  label: string;
  activeValue: string;
  activeLabel: string;
  activeIcon: ComponentType<ComposerIconProps>;
  active: boolean;
  usingDefault?: boolean;
  options: OptionMenuItem[];
  disabled: boolean;
  disabledReason?: string | null;
  onSelect: (value: string) => void;
}): ReactElement {
  const reasonId = useId();
  return (
    <ComposerMenu
      label={label}
      className="m-product-option-menu"
      contentClassName="m-product-option-popover"
      disabled={disabled}
      disabledReason={disabledReason ?? null}
      trigger={
        <button
          type="button"
          className="app-composer-toolbar-control"
          aria-label={`${label}: ${activeLabel}`}
          aria-description={disabledReason ?? undefined}
          aria-disabled={disabledReason ? true : undefined}
          title={disabledReason ?? `${label}: ${activeLabel}`}
          data-active={active}
        >
          <ActiveIcon aria-hidden="true" />
          {usingDefault ? (
            <WorkspaceDefaultIcon
              aria-hidden="true"
              className="app-composer-default-indicator"
            />
          ) : null}
          <span className="m-composer-control-label">{label}</span>
        </button>
      }
    >
      <DropdownMenu.Label asChild>
        <strong>{label}</strong>
      </DropdownMenu.Label>
      <DropdownMenu.RadioGroup
        value={activeValue}
        onValueChange={(value) => {
          const option = options.find((item) => item.value === value);
          if (!disabled && option && !option.disabled && !option.disabledReason)
            onSelect(value);
        }}
      >
        {options.map((option) => {
          const Icon = option.icon;
          return (
            <DropdownMenu.RadioItem
              key={option.value}
              value={option.value}
              disabled={
                disabled ||
                option.disabled === true ||
                Boolean(option.disabledReason)
              }
              asChild
            >
              <button
                type="button"
                data-active={option.value === activeValue}
                disabled={
                  disabled || option.disabled || Boolean(option.disabledReason)
                }
                aria-label={`Choose ${option.label}`}
                aria-describedby={
                  option.disabledReason
                    ? `${reasonId}-${option.value}`
                    : undefined
                }
              >
                <span>
                  <Icon aria-hidden="true" />
                </span>
                <span>
                  <strong>{option.label}</strong>
                  {option.disabledReason ? (
                    <small id={`${reasonId}-${option.value}`}>
                      {option.disabledReason}
                    </small>
                  ) : option.description ? (
                    <small>{option.description}</small>
                  ) : null}
                </span>
                <DropdownMenu.ItemIndicator>
                  <Check aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
              </button>
            </DropdownMenu.RadioItem>
          );
        })}
      </DropdownMenu.RadioGroup>
    </ComposerMenu>
  );
}

export function WorkspaceMenu({
  session,
  workspaces,
  disabled,
  onCommand,
}: {
  session: ProductSession;
  workspaces: ProductShell["workspaces"];
  disabled: boolean;
  onCommand: ProductCommandHandler;
}): ReactElement {
  const [pathDialogOpen, setPathDialogOpen] = useState(false);
  const [path, setPath] = useState("");
  const [pathError, setPathError] = useState<string | null>(null);
  const [pathPending, setPathPending] = useState(false);
  const current = workspaces.find(
    (workspace) => workspace.root === session.workspace,
  );
  const label = current?.label ?? session.workspace ?? "No workspace";
  const selectPath = async (): Promise<void> => {
    const workspace = path.trim();
    if (!workspace) {
      setPathError("Enter a folder path on the connected client.");
      return;
    }
    setPathPending(true);
    setPathError(null);
    try {
      const accepted = await onCommand({
        kind: "set-session-workspace",
        sessionId: session.id,
        workspace,
      });
      if (accepted) setPathDialogOpen(false);
      else
        setPathError(
          "Folder could not be selected. Check the path and try again.",
        );
    } catch (error) {
      setPathError(
        error instanceof Error
          ? error.message
          : "Folder could not be selected. Try again.",
      );
    } finally {
      setPathPending(false);
    }
  };
  return (
    <>
      <ComposerMenu
        label="Workspace"
        className="m-product-menu"
        contentClassName="m-product-menu-popover"
        disabled={disabled}
        trigger={
          <button
            type="button"
            className="app-composer-toolbar-pill app-composer-toolbar-control"
            aria-label={`Workspace: ${label}`}
            title={session.workspace}
          >
            <WorkspaceIcon aria-hidden="true" />
            <span>{label}</span>
            <DropdownIcon aria-hidden="true" />
          </button>
        }
      >
        <DropdownMenu.RadioGroup
          value={session.workspace ?? ""}
          onValueChange={(workspace) =>
            void onCommand(
              workspace
                ? {
                    kind: "set-session-workspace",
                    sessionId: session.id,
                    workspace,
                  }
                : { kind: "clear-session-workspace", sessionId: session.id },
            )
          }
        >
          {workspaces.map((workspace) => (
            <DropdownMenu.RadioItem
              key={workspace.root}
              value={workspace.root}
              disabled={disabled}
              asChild
            >
              <button
                type="button"
                disabled={disabled}
                data-active={workspace.root === session.workspace}
                title={workspace.root}
              >
                <span>{workspace.label}</span>
                <small>{workspace.sessionCount}</small>
              </button>
            </DropdownMenu.RadioItem>
          ))}
          <DropdownMenu.RadioItem value="" disabled={disabled} asChild>
            <button
              type="button"
              disabled={disabled}
              data-active={!session.workspace}
            >
              No workspace
            </button>
          </DropdownMenu.RadioItem>
        </DropdownMenu.RadioGroup>
        <DropdownMenu.Item
          onSelect={() => {
            setPath(session.workspace ?? "");
            setPathError(null);
            setPathDialogOpen(true);
          }}
          asChild
        >
          <button type="button" disabled={disabled}>
            Other folder…
          </button>
        </DropdownMenu.Item>
      </ComposerMenu>
      {pathDialogOpen ? (
        <ProductModal
          title="Workspace folder"
          dismissible={!pathPending}
          onClose={() => setPathDialogOpen(false)}
        >
          <form
            className="m-product-workspace-form"
            onSubmit={(event) => {
              event.preventDefault();
              void selectPath();
            }}
          >
            <label>
              Folder path
              <input
                autoFocus
                value={path}
                maxLength={12000}
                disabled={pathPending}
                onChange={(event) => setPath(event.target.value)}
              />
            </label>
            <div className="m-product-card-actions">
              <button
                type="button"
                disabled={pathPending}
                onClick={() => setPathDialogOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" disabled={pathPending || !path.trim()}>
                Use folder
              </button>
              <MessageRow fill lines={2}>
                {pathError}
              </MessageRow>
            </div>
          </form>
        </ProductModal>
      ) : null}
    </>
  );
}
