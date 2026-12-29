"use client";

import { useEffect, useState, type ReactElement } from "react";
import { api, call } from "@/api/client";
import { defaultPulseInstructions } from "@/lib/cloud-pulse-contract";
import { Slot } from "radix-ui";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { MarkdownTextarea } from "./markdown-textarea";
import { useToast } from "./toast";

export function PulseInstructionsEditor({
  children,
}: {
  children: ReactElement<{ onClick?: () => void }>;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setText(null);
    call(api.GET("/pulse-instructions", { signal: abort.signal }))
      .then((result) => setText(result.instructions))
      .catch((reason: Error) => {
        if (!abort.signal.aborted) toast(reason.message, "error");
      });
    return () => abort.abort();
  }, [open, toast]);
  return (
    <>
      <Slot.Root onClick={() => setOpen(true)}>{children}</Slot.Root>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title="Pulse instructions"
        submitLabel="Save"
        submitDisabled={text === null}
        onSubmit={async () => {
          await call(
            api.PUT("/pulse-instructions", {
              body: { instructions: text ?? "" },
            }),
          );
          toast("Instructions saved");
        }}
      >
        <MarkdownTextarea
          aria-label="Instructions"
          className="cloud-pulse-instructions"
          value={text ?? ""}
          disabled={text === null}
          maxLength={20000}
          rows={18}
          onChange={(event) => setText(event.target.value)}
        />
        {text !== null && text !== defaultPulseInstructions && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="justify-self-start"
            onClick={() => setText(defaultPulseInstructions)}
          >
            Restore default
          </Button>
        )}
      </FormDialog>
    </>
  );
}
