import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpClientManager } from "../client.ts";
import { saveKeychainSecret } from "../keychain.ts";
import {
  cancelPairing,
  type PairingTicket,
  parsePairingTicket,
  requestPairing,
  waitForPairing,
} from "./pairing.ts";

const keychain = vi.hoisted(() => new Map<string, string>());

vi.mock("../keychain.ts", () => ({
  saveKeychainSecret: vi.fn(async (account: string, secret: string) => {
    keychain.set(account, secret);
  }),
  readKeychainSecret: vi.fn(
    async (account: string) => keychain.get(account) ?? null,
  ),
  deleteKeychainSecret: vi.fn(async (account: string) => {
    keychain.delete(account);
  }),
}));

let directory: string;

const ticket: PairingTicket = {
  slug: "hearth",
  url: "http://192.168.1.20:8420/mcp",
  id: "7f5c",
};

const pending = JSON.stringify({ id: "7f5c", secret: "s3cret" });

const manager = (): McpClientManager =>
  ({
    closeServer: vi.fn(async () => undefined),
  }) as unknown as McpClientManager;

const readUserServers = async (): Promise<unknown> =>
  (
    JSON.parse(await readFile(join(directory, "mcp.json"), "utf8")) as {
      servers: unknown;
    }
  ).servers;

const hearthFetch = (claims: Array<Record<string, unknown>>) => {
  const requests: Array<{ path: string; body: unknown }> = [];
  const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push({
      path: url.pathname,
      body: JSON.parse(String(init?.body)),
    });
    if (url.pathname === "/api/v1/pairing-requests")
      return Response.json(
        {
          id: "7f5c",
          secret: "s3cret",
          status: "pending",
          approveUrl: "http://192.168.1.20:8420/settings/access-tokens",
        },
        { status: 201 },
      );
    if (url.pathname.endsWith("/cancel"))
      return new Response(null, { status: 204 });
    return Response.json(claims.shift() ?? { status: "expired" });
  });
  return { fetchFn, requests };
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "machdoch-pairing-"));
  vi.stubEnv("MACHDOCH_USER_CONFIG_DIR", directory);
  keychain.clear();
  vi.mocked(saveKeychainSecret).mockClear();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe("requestPairing", () => {
  it("asks for access, keeps the secret in the keychain and opens the approval page", async () => {
    const { fetchFn, requests } = hearthFetch([]);
    const openApprovalUrl = vi.fn();

    await expect(
      requestPairing({
        slug: "hearth",
        url: "http://192.168.1.20:8420/mcp",
        fetchFn,
        deviceName: "STUDIO",
        openApprovalUrl,
      }),
    ).resolves.toEqual(ticket);
    expect(requests).toEqual([
      {
        path: "/api/v1/pairing-requests",
        body: { deviceName: "STUDIO", clientName: "Machdoch", access: "write" },
      },
    ]);
    expect(keychain.get("hearth-pairing")).toBe(pending);
    expect(openApprovalUrl).toHaveBeenCalledWith(
      "http://192.168.1.20:8420/settings/access-tokens",
    );
  });

  it("withdraws the request when the approval page cannot open", async () => {
    const { fetchFn, requests } = hearthFetch([]);

    await expect(
      requestPairing({
        slug: "hearth",
        url: "http://192.168.1.20:8420/mcp",
        fetchFn,
        openApprovalUrl: () => {
          throw new Error("No browser.");
        },
      }),
    ).rejects.toThrow("No browser.");
    expect(requests.at(-1)).toEqual({
      path: "/api/v1/pairing-requests/7f5c/cancel",
      body: { secret: "s3cret" },
    });
    expect(keychain.size).toBe(0);
  });

  it("refuses plain http outside the local network and apps without pairing", async () => {
    const { fetchFn } = hearthFetch([]);
    const options = { fetchFn, openApprovalUrl: vi.fn() };

    await expect(
      requestPairing({
        ...options,
        slug: "hearth",
        url: "http://hearth.example.com/mcp",
      }),
    ).rejects.toThrow("http:// on the local network");
    await expect(
      requestPairing({
        ...options,
        slug: "mimorii",
        url: "https://mimorii.app/mcp",
      }),
    ).rejects.toThrow("mimorii does not connect by pairing.");
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("waitForPairing", () => {
  it("connects after the owner approves and keeps only the token in the keychain", async () => {
    keychain.set("hearth-pairing", pending);
    const { fetchFn, requests } = hearthFetch([
      { status: "pending" },
      { status: "approved", token: "hearth_abc", access: "write" },
    ]);

    await expect(
      waitForPairing({
        workspaceRoot: directory,
        ticket,
        manager: manager(),
        fetchFn,
        claimIntervalMs: 1,
      }),
    ).resolves.toEqual({
      slug: "hearth",
      url: "http://192.168.1.20:8420/mcp",
      status: "connected",
    });
    expect(requests).toEqual([
      {
        path: "/api/v1/pairing-requests/7f5c/claim",
        body: { secret: "s3cret" },
      },
      {
        path: "/api/v1/pairing-requests/7f5c/claim",
        body: { secret: "s3cret" },
      },
    ]);
    expect([...keychain]).toEqual([["hearth", "hearth_abc"]]);
    expect(await readUserServers()).toEqual([
      {
        id: "hearth",
        preset: "hearth",
        enabled: true,
        transport: {
          type: "streamable-http",
          url: "http://192.168.1.20:8420/mcp",
        },
      },
    ]);
  });

  it("reports a denied request and forgets its secret", async () => {
    keychain.set("hearth-pairing", pending);
    const { fetchFn } = hearthFetch([{ status: "denied" }]);

    await expect(
      waitForPairing({
        workspaceRoot: directory,
        ticket,
        manager: manager(),
        fetchFn,
        claimIntervalMs: 1,
      }),
    ).resolves.toMatchObject({ status: "denied" });
    expect(keychain.size).toBe(0);
    expect(saveKeychainSecret).not.toHaveBeenCalled();
  });

  it("reports a request without a kept secret as expired", async () => {
    keychain.set("hearth-pairing", JSON.stringify({ id: "old", secret: "x" }));
    const { fetchFn } = hearthFetch([]);

    await expect(
      waitForPairing({
        workspaceRoot: directory,
        ticket,
        manager: manager(),
        fetchFn,
      }),
    ).resolves.toMatchObject({ status: "expired" });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("cancelPairing", () => {
  it("withdraws the request with its secret and forgets the secret", async () => {
    keychain.set("hearth-pairing", pending);
    const { fetchFn, requests } = hearthFetch([]);

    await expect(cancelPairing({ ticket, fetchFn })).resolves.toEqual({
      slug: "hearth",
    });
    expect(requests).toEqual([
      {
        path: "/api/v1/pairing-requests/7f5c/cancel",
        body: { secret: "s3cret" },
      },
    ]);
    expect(keychain.size).toBe(0);
    await expect(cancelPairing({ ticket, fetchFn })).resolves.toEqual({
      slug: "hearth",
    });
    expect(requests).toHaveLength(1);
  });
});

describe("parsePairingTicket", () => {
  it("accepts only a ticket for the named app on the local network", () => {
    expect(parsePairingTicket("hearth", JSON.stringify(ticket))).toEqual(
      ticket,
    );
    expect(() => parsePairingTicket("hearth", "{")).toThrow(
      "The pairing ticket is not JSON.",
    );
    expect(() =>
      parsePairingTicket(
        "hearth",
        JSON.stringify({ ...ticket, slug: "other" }),
      ),
    ).toThrow("This is not a pairing ticket for hearth.");
    expect(() =>
      parsePairingTicket(
        "hearth",
        JSON.stringify({ ...ticket, url: "http://hearth.example.com/mcp" }),
      ),
    ).toThrow("http:// on the local network");
  });
});
