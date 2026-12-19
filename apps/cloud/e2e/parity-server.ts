import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const origin = new URL(process.env.MACHDOCH_CLOUD_ORIGIN ?? "");
const internalPort = Number(origin.port) + 1;
const directory = join(root, ".tmp", "parity");
const keyPath = join(directory, "tls.key");
const certificatePath = join(directory, "tls.crt");

mkdirSync(directory, { recursive: true });
execFileSync(
  process.env.OPENSSL_PATH ?? "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    keyPath,
    "-out",
    certificatePath,
    "-days",
    "1",
    "-subj",
    "/CN=127.0.0.1",
    "-addext",
    "subjectAltName=IP:127.0.0.1",
  ],
  { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } },
);

const server = spawn(
  process.execPath,
  ["--import", "@oxc-node/core/register", "src/server.ts", "serve"],
  {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(internalPort),
      MACHDOCH_CLOUD_LISTEN_ADDRESS: "127.0.0.1",
    },
    stdio: "inherit",
  },
);
server.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => server.kill(signal));

createServer(
  { key: readFileSync(keyPath), cert: readFileSync(certificatePath) },
  (incoming, outgoing) => {
    const upstream = request(
      {
        hostname: "127.0.0.1",
        port: internalPort,
        path: incoming.url,
        method: incoming.method,
        headers: incoming.headers,
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    upstream.on("error", () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    incoming.pipe(upstream);
  },
).listen(Number(origin.port), "127.0.0.1");
