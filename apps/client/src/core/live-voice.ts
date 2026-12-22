import { AiError, startRealtimeTranscription } from "@pureportal/ai";
import type { UserSpeechToTextConfigFile } from "./runtime-contract.generated.js";
import {
  liveVoiceRequestSchema,
  liveVoiceSessionSchema,
  type LiveVoiceSession,
} from "@machdoch/fleet-protocol/live-voice";
import { loadUserConfigFile, loadRuntimeEnvironment } from "./env.js";
import { loadRuntimeConfig } from "./config.js";
import { executeInternalTaskModelInference } from "./internal-task-model.js";
import {
  speechEditingPrompt,
  extractEditedSpeech,
} from "../shared/speech-text.js";

const LIVE_MODELS = {
  openai: "gpt-live-transcribe",
  google: "gemini-3.5-transcribe-live",
} as const;

function authorizationFailure(error: unknown): Error {
  if (!(error instanceof AiError))
    return new Error("Live voice authorization failed.");
  return new Error(
    `Live voice authorization failed${error.status ? ` (${error.status})` : ""}. Check the speech provider's API key and model access.`,
  );
}

export async function runLiveVoiceRequest(
  workspaceRoot: string,
  input: unknown,
): Promise<LiveVoiceSession | { text: string }> {
  const request = liveVoiceRequestSchema.parse(input);
  const { config } = await loadUserConfigFile();
  const speech = config.speechToText ?? {};
  const provider = speech.activeProvider;
  if (provider !== "openai" && provider !== "google")
    throw new Error(
      "Select OpenAI or Google speech input in Settings to use live voice.",
    );
  if (request.action === "process") {
    if (!speech.autoFormat && !speech.autoTranslateToEnglish)
      return { text: request.text };
    const runtime = await loadRuntimeConfig(workspaceRoot);
    const turn = await executeInternalTaskModelInference(runtime, {
      systemPrompt: speechEditingPrompt(request.text, {
        autoFormat: speech.autoFormat === true,
        autoTranslateToEnglish: speech.autoTranslateToEnglish === true,
      }),
      userPrompt: "Return the edited transcript.",
      signal: AbortSignal.timeout(120_000),
    });
    return { text: extractEditedSpeech(turn.text) };
  }
  return createLiveVoiceSession(provider, speech);
}

export async function createLiveVoiceSession(
  provider: "openai" | "google",
  speech: UserSpeechToTextConfigFile = {},
): Promise<LiveVoiceSession> {
  const env = await loadRuntimeEnvironment();
  const key = env[provider === "openai" ? "OPENAI_API_KEY" : "GOOGLE_API_KEY"];
  if (!key)
    throw new Error(
      `Configure the ${provider === "openai" ? "OpenAI" : "Google"} API key in Settings before starting live voice.`,
    );
  const keywords = (speech.keyTerms ?? [])
    .filter((term) => typeof term === "string" && term.trim())
    .slice(0, 100)
    .map((term) => term.slice(0, 100));
  const prompt =
    provider === "openai" && speech.speechContext
      ? speech.speechContext.slice(0, 4000)
      : undefined;
  const session = await startRealtimeTranscription({
    provider: provider === "openai" ? "openai" : "gemini",
    connection: { apiKey: key },
    model: LIVE_MODELS[provider],
    keywords,
    ...(prompt ? { prompt } : {}),
    manualTurns: true,
  }).catch((error: unknown) => {
    throw authorizationFailure(error);
  });
  return liveVoiceSessionSchema.parse({
    provider,
    url: session.url,
    protocols: session.protocols,
    expiresAt: session.expiresAt,
    sampleRate: session.sampleRate,
    ...(provider === "google" ? { setup: session.setup } : {}),
  });
}
