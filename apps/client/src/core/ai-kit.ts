import {
  AiError,
  type AiConnection,
  type AiImageRequest,
  type AiRealtimeSpeechRequest,
  type AiRequest,
  type AiSpeechRequest,
  type AiSpeechStreamRequest,
  type AiTranscriptionRequest,
  type AiVectorizeRequest,
  type AiVoiceCreateRequest,
  type AiVoiceDesignRequest,
  type AiVoiceListRequest,
  type AiVoiceRequest,
  type AiVoiceUpdate,
  type ApiProvider,
  createVoice,
  deleteVoice,
  designVoice,
  generateImage,
  getVoice,
  isApiProvider,
  listModels,
  listVoices,
  privateNetworkEnabled,
  run,
  speak,
  startRealtimeSpeech,
  streamSpeech,
  transcribe,
  updateVoice,
  vectorizeImage,
  verifyConnection,
} from "@pureportal/ai";

const MAX_REQUEST_BYTES = 256 * 1024 * 1024;

type ConnectionField = "apiKey" | "baseUrl" | "region";

const CONNECTION_FIELDS: ReadonlySet<string> = new Set<ConnectionField>([
  "apiKey",
  "baseUrl",
  "region",
]);

const VOICE_SETTINGS = [
  "model",
  "voice",
  "samples",
  "speakers",
  "format",
  "sampleRate",
  "temperature",
  "topP",
  "latency",
  "chunkLength",
  "minChunkLength",
  "normalize",
  "language",
  "pronunciations",
];

const SAMPLING = ["temperature", "topP", "presencePenalty", "maxOutputTokens"];

const REQUEST_FIELDS = {
  run: new Set([
    "model",
    "effort",
    "prompt",
    "instructions",
    "images",
    "outputSchema",
    "maxOutputTokens",
    "temperature",
    "timeoutMs",
  ]),
  image: new Set([
    "model",
    "prompt",
    "images",
    "size",
    "quality",
    "background",
    "format",
    "count",
    "instructions",
    ...SAMPLING,
    "timeoutMs",
    "retry",
  ]),
  vectorize: new Set([
    "model",
    "image",
    "size",
    "targetSize",
    "autoCrop",
    ...SAMPLING,
    "timeoutMs",
    "retry",
  ]),
  speak: new Set([
    "model",
    "text",
    "voice",
    "speed",
    "instructions",
    "language",
    "format",
    "timeoutMs",
    "retry",
  ]),
  transcribe: new Set([
    "model",
    "audio",
    "language",
    "prompt",
    "keywords",
    "segments",
    "words",
    "timeoutMs",
    "retry",
  ]),
  streamSpeech: new Set([...VOICE_SETTINGS, "text", "timeoutMs", "retry"]),
  realtimeSpeech: new Set(VOICE_SETTINGS),
  voices: new Set([
    "page",
    "pageSize",
    "search",
    "language",
    "own",
    "timeoutMs",
  ]),
  voice: new Set(["voice", "timeoutMs"]),
  updateVoice: new Set(["voice", "name", "visibility", "timeoutMs", "retry"]),
  deleteVoice: new Set(["voice", "timeoutMs", "retry"]),
  createVoice: new Set([
    "name",
    "samples",
    "visibility",
    "signatures",
    "enhanceAudio",
    "generatePreview",
    "timeoutMs",
    "retry",
  ]),
  designVoice: new Set([
    "model",
    "description",
    "text",
    "count",
    "timeoutMs",
    "retry",
  ]),
} as const;

type RequestCall = keyof typeof REQUEST_FIELDS;

type AiKitRequest =
  | {
      call: RequestCall;
      provider: ApiProvider;
      connection: AiConnection;
      request: Record<string, unknown>;
    }
  | {
      call: "verify" | "models";
      provider: ApiProvider;
      connection: AiConnection;
    };

export type AiKitEnvelope =
  | { ok: true; result: unknown }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        uncertain: boolean;
        status: number | null;
        requestId: string | null;
      };
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isConnectionField(name: string): name is ConnectionField {
  return CONNECTION_FIELDS.has(name);
}

function isRequestCall(call: unknown): call is RequestCall {
  return typeof call === "string" && Object.hasOwn(REQUEST_FIELDS, call);
}

function parseConnection(value: unknown): AiConnection {
  if (!isRecord(value))
    throw new AiError("invalid_request", "The connection is missing.");
  const connection: AiConnection = {
    allowPrivateNetwork: privateNetworkEnabled(),
  };
  for (const [name, entry] of Object.entries(value)) {
    if (!isConnectionField(name) || typeof entry !== "string")
      throw new AiError("invalid_request", "The connection is invalid.");
    connection[name] = entry;
  }
  return connection;
}

function parseRequest(
  call: RequestCall,
  value: unknown,
): Record<string, unknown> {
  if (
    !isRecord(value) ||
    Object.keys(value).some((name) => !REQUEST_FIELDS[call].has(name))
  )
    throw new AiError("invalid_request", "The AI request is invalid.");
  return value;
}

function parseAiKitRequest(raw: string): AiKitRequest {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new AiError("invalid_request", "The AI request is not valid JSON.");
  }
  if (!isRecord(value))
    throw new AiError("invalid_request", "The AI request is invalid.");
  const { call, provider } = value;
  if (!isApiProvider(provider))
    throw new AiError("invalid_request", "Choose a supported AI provider.");
  const connection = parseConnection(value.connection);
  if (isRequestCall(call))
    return {
      call,
      provider,
      connection,
      request: parseRequest(call, value.request),
    };
  if ((call === "verify" || call === "models") && value.request === undefined)
    return { call, provider, connection };
  throw new AiError("invalid_request", "The AI call is not supported.");
}

async function executeAiKitRequest(
  input: AiKitRequest,
  write: (line: string) => void,
): Promise<unknown> {
  const { provider, connection } = input;
  switch (input.call) {
    case "verify":
      await verifyConnection(provider, connection);
      return null;
    case "models":
      return listModels(provider, connection);
    case "run":
      return run({
        ...(input.request as Partial<AiRequest>),
        provider,
        connection,
      });
    case "image":
      return generateImage({
        ...(input.request as unknown as AiImageRequest),
        provider,
        connection,
      });
    case "speak":
      return speak({
        ...(input.request as unknown as AiSpeechRequest),
        provider,
        connection,
      });
    case "transcribe":
      return transcribe({
        ...(input.request as unknown as AiTranscriptionRequest),
        provider,
        connection,
      });
    case "vectorize":
      return vectorizeImage({
        ...(input.request as unknown as AiVectorizeRequest),
        provider,
        connection,
      });
    case "streamSpeech":
      return streamSpeech({
        ...(input.request as unknown as AiSpeechStreamRequest),
        provider,
        connection,
        onAudio: (chunk) =>
          write(
            JSON.stringify({
              event: "audio",
              data: Buffer.from(chunk).toString("base64"),
            }),
          ),
      });
    case "realtimeSpeech":
      return startRealtimeSpeech({
        ...(input.request as unknown as AiRealtimeSpeechRequest),
        provider,
        connection,
      });
    case "voices":
      return listVoices({
        ...(input.request as unknown as AiVoiceListRequest),
        provider,
        connection,
      });
    case "voice":
      return getVoice({
        ...(input.request as unknown as AiVoiceRequest),
        provider,
        connection,
      });
    case "updateVoice":
      await updateVoice({
        ...(input.request as unknown as AiVoiceUpdate),
        provider,
        connection,
      });
      return null;
    case "deleteVoice":
      await deleteVoice({
        ...(input.request as unknown as AiVoiceRequest),
        provider,
        connection,
      });
      return null;
    case "createVoice":
      return createVoice({
        ...(input.request as unknown as AiVoiceCreateRequest),
        provider,
        connection,
      });
    case "designVoice":
      return designVoice({
        ...(input.request as unknown as AiVoiceDesignRequest),
        provider,
        connection,
      });
  }
}

function aiKitFailure(error: unknown, dispatched: boolean): AiKitEnvelope {
  if (error instanceof AiError)
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        uncertain: error.uncertain,
        status: error.status,
        requestId: error.requestId,
      },
    };
  return {
    ok: false,
    error: {
      code: "failed",
      message: "The AI request failed.",
      uncertain: dispatched,
      status: null,
      requestId: null,
    },
  };
}

async function readRequest(input: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of input as AsyncIterable<Buffer | string>) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    length += bytes.byteLength;
    if (length > MAX_REQUEST_BYTES)
      throw new AiError("invalid_request", "The AI request is too large.");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, length).toString("utf8");
}

export async function runAiKitCommand(
  input: NodeJS.ReadableStream,
  write: (line: string) => void,
): Promise<void> {
  let request: AiKitRequest;
  try {
    request = parseAiKitRequest(await readRequest(input));
  } catch (error) {
    write(JSON.stringify(aiKitFailure(error, false)));
    return;
  }
  let envelope: AiKitEnvelope;
  try {
    envelope = { ok: true, result: await executeAiKitRequest(request, write) };
  } catch (error) {
    envelope = aiKitFailure(error, true);
  }
  write(JSON.stringify(envelope));
}
