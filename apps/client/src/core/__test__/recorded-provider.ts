import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedExchange {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  status?: number;
  responseHeaders?: Record<string, string>;
  events?: { event: string; data: unknown }[];
  json?: unknown;
}

export interface ReceivedRequest {
  method: string | undefined;
  path: string | undefined;
  headers: Record<string, unknown>;
  body: unknown;
}

export interface RecordedProvider {
  url: string;
  requests: ReceivedRequest[];
}

const servers: Server[] = [];

export async function startRecordedProvider(
  exchanges: RecordedExchange[],
): Promise<RecordedProvider> {
  const requests: ReceivedRequest[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString("utf8");
    requests.push({
      method: request.method,
      path: request.url,
      headers: request.headers,
      body: raw ? JSON.parse(raw) : undefined,
    });
    const exchange = exchanges[requests.length - 1];
    if (!exchange) {
      response.writeHead(599).end();
      return;
    }
    const headers = exchange.responseHeaders ?? {};
    if (exchange.events) {
      response.writeHead(exchange.status ?? 200, {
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
    response.writeHead(exchange.status ?? 200, {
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
