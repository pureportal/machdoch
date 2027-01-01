"use client";

import { useEffect, useRef, useState } from "react";
import { FormMessage } from "@/components/form-message";
import { StableText } from "@/components/stable-text";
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
  submitLabels = [submitLabel],
  onSubmit,
  children,
  focusWhenOpenerRemoved,
  submitDisabled = false,
  message,
  pendingLabel = "Saving…",
  size = "lg",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  submitLabels?: readonly string[];
  onSubmit: (form: FormData) => Promise<void | false>;
  children: React.ReactNode;
  focusWhenOpenerRemoved?: React.RefObject<HTMLElement | null>;
  submitDisabled?: boolean;
  message?: React.ReactNode;
  pendingLabel?: string;
  size?: DialogSize;
}): React.ReactElement {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const submitted = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const submit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pending || !submitted.current) return;
    submitted.current = false;
    if (open) submit.current?.focus({ preventScroll: true });
  }, [open, pending]);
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
            submitted.current = true;
            setPending(true);
            setError("");
            void Promise.resolve()
              .then(() => onSubmit(form))
              .then((result) => {
                if (result !== false) onOpenChange(false);
              })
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
              <FormMessage>{error || message}</FormMessage>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button ref={submit} type="submit" disabled={submitDisabled}>
                <StableText
                  value={pending ? pendingLabel : submitLabel}
                  options={[...submitLabels, pendingLabel]}
                />
              </Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
