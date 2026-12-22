import {
  AiError,
  type AiConnection,
  type AiRequest,
  type ApiProvider,
  isApiProvider,
  privateNetworkEnabled,
  run,
  verifyConnection,
} from "@pureportal/ai";

const MAX_REQUEST_BYTES = 256 * 1024 * 1024;

const RUN_FIELDS = new Set([
  "model",
  "effort",
  "prompt",
  "instructions",
  "images",
  "outputSchema",
  "maxOutputTokens",
  "temperature",
  "timeoutMs",
]);

type AiKitRequest =
  | {
      call: "run";
      provider: ApiProvider;
      connection: AiConnection;
      request: Record<string, unknown>;
    }
  | { call: "verify"; provider: ApiProvider; connection: AiConnection };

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

function parseConnection(value: unknown): AiConnection {
  if (!isRecord(value))
    throw new AiError("invalid_request", "The connection is missing.");
  const connection: AiConnection = {
    allowPrivateNetwork: privateNetworkEnabled(),
  };
  for (const [name, entry] of Object.entries(value)) {
    if ((name !== "apiKey" && name !== "baseUrl") || typeof entry !== "string")
      throw new AiError("invalid_request", "The connection is invalid.");
    connection[name] = entry;
  }
  return connection;
}

function parseRunRequest(value: unknown): Record<string, unknown> {
  if (
    !isRecord(value) ||
    Object.keys(value).some((name) => !RUN_FIELDS.has(name))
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
  if (call === "run")
    return {
      call,
      provider,
      connection,
      request: parseRunRequest(value.request),
    };
  if (call === "verify") return { call, provider, connection };
  throw new AiError("invalid_request", "The AI call is not supported.");
}

async function executeAiKitRequest(input: AiKitRequest): Promise<unknown> {
  if (input.call === "verify") {
    await verifyConnection(input.provider, input.connection);
    return null;
  }
  return run({
    ...(input.request as Partial<AiRequest>),
    provider: input.provider,
    connection: input.connection,
  });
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
    envelope = { ok: true, result: await executeAiKitRequest(request) };
  } catch (error) {
    envelope = aiKitFailure(error, true);
  }
  write(JSON.stringify(envelope));
}
