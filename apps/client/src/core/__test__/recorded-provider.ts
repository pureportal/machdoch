import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type RecordedForm = Record<string, string | string[]>;

export interface RecordedExchange {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  form?: RecordedForm;
  status?: number;
  responseHeaders?: Record<string, string>;
  events?: { event: string; data: unknown }[];
  json?: unknown;
  binary?: string;
}

export interface ReceivedRequest {
  method: string | undefined;
  path: string | undefined;
  headers: Record<string, unknown>;
  body: unknown;
  form: RecordedForm | undefined;
}

export interface RecordedProvider {
  url: string;
  requests: ReceivedRequest[];
}

const servers: Server[] = [];

async function readForm(
  raw: Buffer,
  contentType: string,
): Promise<RecordedForm> {
  const form: RecordedForm = {};
  const data = await new Response(new Uint8Array(raw), {
    headers: { "content-type": contentType },
  }).formData();
  for (const [name, value] of data) {
    const entry =
      typeof value === "string"
        ? value
        : `file:${value.name}:${value.type}:${value.size}`;
    const existing = form[name];
    form[name] =
      existing === undefined
        ? entry
        : [...(Array.isArray(existing) ? existing : [existing]), entry];
  }
  return form;
}

async function receive(request: IncomingMessage): Promise<ReceivedRequest> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks);
  const contentType = request.headers["content-type"] ?? "";
  const multipart = contentType.startsWith("multipart/form-data");
  return {
    method: request.method,
    path: request.url,
    headers: request.headers,
    body:
      multipart || raw.length === 0
        ? undefined
        : JSON.parse(raw.toString("utf8")),
    form: multipart ? await readForm(raw, contentType) : undefined,
  };
}

export async function startRecordedProvider(
  exchanges: RecordedExchange[],
): Promise<RecordedProvider> {
  const requests: ReceivedRequest[] = [];
  const server = createServer(async (request, response) => {
    requests.push(await receive(request));
    const exchange = exchanges[requests.length - 1];
    if (!exchange) {
      response.writeHead(599).end();
      return;
    }
    const headers = exchange.responseHeaders ?? {};
    const status = exchange.status ?? 200;
    if (exchange.events) {
      response.writeHead(status, {
        ...headers,
        "content-type": "text/event-stream",
      });
      response.end(
        exchange.events
          .map(
            ({ event, data }) =>
              `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
          )
          .join(""),
      );
      return;
    }
    if (exchange.binary !== undefined) {
      response.writeHead(status, {
        "content-type": "application/octet-stream",
        ...headers,
      });
      response.end(Buffer.from(exchange.binary, "base64"));
      return;
    }
    response.writeHead(status, {
      ...headers,
      "content-type": "application/json",
    });
    response.end(JSON.stringify(exchange.json));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
  };
}

export async function stopRecordedProviders(): Promise<void> {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
