import { useEffect, useRef, useState } from "react";
import type { ProductMessage } from "@machdoch/fleet-protocol";
import type { ProductCommandHandler } from "@machdoch/product-ui";
import { MessageEditor } from "./message-editor";

export function RemoteMessageEditor({
  message,
  sessionId,
  pending,
  onCommand,
  onClose,
  onValueChange,
  registerSubmit,
}: {
  message: ProductMessage;
  sessionId: string;
  pending: boolean;
  onCommand: ProductCommandHandler;
  onClose: () => void;
  onValueChange: (value: string) => void;
  registerSubmit: (submit: (() => void) | null) => void;
}): React.ReactElement {
  const [value, setValue] = useState(message.content);
  const [submitting, setSubmitting] = useState(false);
  const submit = async (): Promise<void> => {
    if (pending || submitting || !value.trim()) return;
    setSubmitting(true);
    try {
      const submitted = await onCommand({
        kind: "edit-message",
        sessionId,
        messageId: message.id,
        prompt: value,
      });
      if (submitted) onClose();
    } finally {
      setSubmitting(false);
    }
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    registerSubmit(() => void submitRef.current());
    return () => registerSubmit(null);
  }, [registerSubmit]);
  useEffect(() => onValueChange(value), [value, onValueChange]);
  return (
    <MessageEditor
      value={value}
      pending={pending || submitting}
      onChange={setValue}
      onCancel={onClose}
      onSubmit={() => void submit()}
    />
  );
}
