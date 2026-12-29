import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";

export interface CommittedTextInputProps {
  value: string;
  readOnly: boolean;
  onFocus: () => void;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onBlur: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export const useCommittedText = ({
  value,
  pending,
  normalize,
  commit,
}: {
  value: string;
  pending: boolean;
  normalize: (draft: string) => string;
  commit: (next: string) => Promise<boolean>;
}): {
  editing: boolean;
  startEditing: () => void;
  inputProps: CommittedTextInputProps;
} => {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  const saving = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  const save = (): void => {
    if (pending || saving.current) return;
    const next = cancelled.current ? value : normalize(draft);
    cancelled.current = false;
    setDraft(next);
    if (next === value) {
      setEditing(false);
      return;
    }
    saving.current = true;
    void commit(next).then((saved) => {
      saving.current = false;
      if (saved) setEditing(false);
    });
  };

  return {
    editing,
    startEditing: () => setEditing(true),
    inputProps: {
      value: draft,
      readOnly: pending,
      onFocus: () => setEditing(true),
      onChange: (event) => setDraft(event.target.value),
      onBlur: save,
      onKeyDown: (event) => {
        if (
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229 ||
          pending ||
          saving.current ||
          (event.key !== "Enter" && event.key !== "Escape")
        )
          return;
        event.preventDefault();
        cancelled.current = event.key === "Escape";
        event.currentTarget.blur();
      },
    },
  };
};
