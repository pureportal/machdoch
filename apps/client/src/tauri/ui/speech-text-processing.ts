import { invoke } from "@tauri-apps/api/core";
import { runInternalDesktopTask } from "./internal-task-model";
import { cancelDesktopTask, type UserSpeechToTextProvider } from "./runtime";
import { awaitSpeechOperation } from "./speech-operation";
import {
  isLocalSpeechProvider,
  translatesNatively,
} from "../../shared/local-speech";

import { speechEditingPrompt, extractEditedSpeech } from "../../shared/speech-text";

export interface SpeechTextProcessingOptions {
  provider: UserSpeechToTextProvider;
  text: string;
  autoTranslateToEnglish: boolean;
  autoFormat: boolean;
  signal?: AbortSignal;
}

export const processUserSpeechText = async (
  options: SpeechTextProcessingOptions,
): Promise<string> => {
  options.signal?.throwIfAborted();
  const transcript = options.text.trim();
  if (!transcript) {
    throw new Error("Expected a non-empty speech transcript.");
  }
  if (transcript.length > 20_000) {
    throw new Error("Speech transcript is too long to process.");
  }
  if (isLocalSpeechProvider(options.provider)) {
    if (
      !options.autoTranslateToEnglish ||
      translatesNatively(options.provider)
    ) {
      return transcript;
    }
    return awaitSpeechOperation(
      invoke<string>("translate_text", {
        text: transcript,
        targetLanguage: "English",
      }),
      options.signal,
    );
  }
  if (!options.autoFormat && !options.autoTranslateToEnglish) {
    return transcript;
  }

  const instructions = speechEditingPrompt(transcript, options);
  const controller = new AbortController();
  const taskId = crypto.randomUUID();
  const cancel = (): void => controller.abort(options.signal?.reason);
  const cancelTask = (): void => {
    void cancelDesktopTask(taskId).catch((error: unknown) => {
      console.error("Could not cancel speech text processing", error);
    });
  };
  options.signal?.addEventListener("abort", cancel, { once: true });
  controller.signal.addEventListener("abort", cancelTask, { once: true });
  const timeout = setTimeout(
    () =>
      controller.abort(
        new Error("Speech text processing timed out. Try again."),
      ),
    120_000,
  );
  let result: Awaited<ReturnType<typeof runInternalDesktopTask>>;
  try {
    result = await awaitSpeechOperation(
      runInternalDesktopTask(
        null,
        instructions,
        {
          mode: "ask",
          taskId,
        },
        controller.signal,
      ),
      controller.signal,
    );
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", cancel);
    controller.signal.removeEventListener("abort", cancelTask);
  }
  const execution = result.execution;
  if (execution.status !== "executed" && execution.status !== "planned") {
    throw new Error(execution.reason ?? execution.summary);
  }

  return extractEditedSpeech(execution.response?.markdown ?? execution.summary);
};
