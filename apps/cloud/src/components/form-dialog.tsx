"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTitle,
  type DialogSize,
} from "@/components/ui/dialog";

export function FormDialog({
  open,
  onOpenChange,
  title,
  submitLabel,
  onSubmit,
  children,
  focusWhenOpenerRemoved,
  submitDisabled = false,
  pendingLabel = "Saving…",
  size = "lg",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  onSubmit: (form: FormData) => Promise<void>;
  children: React.ReactNode;
  focusWhenOpenerRemoved?: React.RefObject<HTMLElement | null>;
  submitDisabled?: boolean;
  pendingLabel?: string;
  size?: DialogSize;
}): React.ReactElement {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const submit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pending && error) submit.current?.focus({ preventScroll: true });
  }, [error, pending]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting.current) return;
        setError("");
        onOpenChange(next);
      }}
    >
      <DialogContent
        size={size}
        aria-describedby={undefined}
        closeDisabled={pending}
        onOpenAutoFocus={() => {
          returnFocus.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocus.current?.isConnected
            ? returnFocus.current
            : focusWhenOpenerRemoved?.current;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <form
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
              return;
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (submitting.current || submitDisabled) return;
            const form = new FormData(event.currentTarget);
            submitting.current = true;
            setPending(true);
            setError("");
            void Promise.resolve()
              .then(() => onSubmit(form))
              .then(() => onOpenChange(false))
              .catch((reason: unknown) =>
                setError(
                  reason instanceof Error
                    ? reason.message
                    : "Changes could not be saved. Try again.",
                ),
              )
              .finally(() => {
                submitting.current = false;
                setPending(false);
              });
          }}
        >
          <fieldset
            disabled={pending}
            className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-[18px]"
          >
            {children}
            <DialogFooter>
              {error ? (
                <p role="alert" className="fleet-dialog-error">
                  {error}
                </p>
              ) : null}
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button ref={submit} type="submit" disabled={submitDisabled}>
                {pending ? pendingLabel : submitLabel}
              </Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
