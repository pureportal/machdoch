import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaStudioState } from "../../../core/media/contracts.js";
import { saveMediaStudioState } from "./media-studio-store";

const SAVE_RETRY_MS = 5_000;

export function useMediaStudioAutosave(
  state: MediaStudioState,
  enabled: boolean,
) {
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<MediaStudioState | null>(null);
  const sequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);
  const latest = useRef(state);
  latest.current = state;

  const flush = useCallback(async () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const value = pending.current;
    if (!value) return;
    pending.current = null;
    const saving = ++sequence.current;
    try {
      await saveMediaStudioState(value);
      if (saving === sequence.current) setError(null);
    } catch (failure: unknown) {
      if (saving !== sequence.current) return;
      setError(
        failure instanceof Error
          ? failure.message
          : "Media Studio settings could not be saved.",
      );
      if (mounted.current && pending.current === null) {
        pending.current = value;
        timer.current = setTimeout(() => void flush(), SAVE_RETRY_MS);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    pending.current = state;
    timer.current = setTimeout(() => void flush(), 250);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [enabled, flush, state]);

  useEffect(() => {
    mounted.current = true;
    const save = () => void flush();
    window.addEventListener("pagehide", save);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [flush]);

  const retry = useCallback(async () => {
    if (!enabled) return;
    pending.current = latest.current;
    await flush();
  }, [enabled, flush]);

  return { error, retry };
}
