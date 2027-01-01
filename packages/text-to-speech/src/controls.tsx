import {
  cloneElement,
  useId,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import type { SpeechBackend, SpeechExportInput } from "@machdoch/speech";
export type Run = (task: () => Promise<unknown>) => Promise<void>;
export const OWNER = "text-to-speech";
export const BACKENDS: SpeechBackend[] = ["drama3", "qwen3-tts", "fish-cloud", "sglang", "openai", "google"];
export const BACKEND_LABELS: Record<SpeechBackend, string> = { drama3: "Drama 3 · Local", "qwen3-tts": "Qwen3-TTS · Local", "fish-cloud": "Fish Audio", sglang: "Self-hosted", openai: "OpenAI", google: "Google" };
export const FORMATS: SpeechExportInput["format"][] = ["wav", "mp3", "opus", "flac", "m4b", "srt", "vtt", "txt", "json", "archive"];
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function MessageRow({
  id,
  tone = "error",
  lines = 1,
  children,
}: {
  id?: string;
  tone?: "error" | "status";
  lines?: number;
  children?: ReactNode;
}) {
  return (
    <p
      id={id}
      className="tts-message"
      data-tone={tone}
      role={tone === "error" ? "alert" : "status"}
      style={{ "--tts-message-lines": lines } as CSSProperties}
    >
      {children}
    </p>
  );
}

export function StableLabel({
  options,
  children,
}: {
  options: readonly string[];
  children: string;
}) {
  return (
    <span className="tts-stable-label">
      <span>{children}</span>
      {options
        .filter((option) => option !== children)
        .map((option) => (
          <span key={option} aria-hidden="true" data-label={option} />
        ))}
    </span>
  );
}

export function Field({
  label,
  reserved = false,
  children,
}: {
  label: string;
  reserved?: boolean;
  children: ReactElement<{ id?: string }>;
}) {
  const id = useId();
  return (
    <div className={reserved ? "tts-field tts-reserved" : "tts-field"}>
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  );
}

export function formNumber(data: FormData, name: string): number {
  const raw = String(data.get(name) ?? "").trim();
  const value = Number(raw);
  if (!raw || !Number.isFinite(value)) throw new Error("Enter a number for " + name + ".");
  return value;
}
