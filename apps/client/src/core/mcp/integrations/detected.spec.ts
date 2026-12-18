import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerLocalServer, type LanServer } from "@pureportal/discovery";
import { connectLocalServer, detectServers } from "./detected.ts";

let directory: string;

const hearth: LanServer = {
  name: "Hearth on kitchen",
  app: "hearth",
  host: "kitchen.local",
  url: "http://kitchen.local:8420/mcp",
  addresses: ["10.5.0.2", "192.168.1.20"],
  address: "192.168.1.20",
};

const readUserServers = async (): Promise<Array<Record<string, unknown>>> =>
  (
    JSON.parse(await readFile(join(directory, "mcp.json"), "utf8")) as {
      servers: Array<Record<string, unknown>>;
    }
  ).servers;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "machdoch-detected-"));
  vi.stubEnv("MACHDOCH_USER_CONFIG_DIR", directory);
  vi.stubEnv("APPDATA", directory);
  vi.stubEnv("XDG_CONFIG_HOME", directory);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("detectServers", () => {
  it("lists discovery file entries and LAN advertisements", async () => {
    await registerLocalServer("howtale", {
      name: "HowTale",
      command: "C:\\Program Files\\HowTale\\howtale.exe",
      args: ["mcp"],
    });
    const detected = await detectServers({
      browse: async () => [
        hearth,
        hearth,
        {
          ...hearth,
          name: "Mimorii",
          app: "mimorii",
          host: "status.lan",
          url: "https://status.lan/mcp",
          address: "192.168.1.30",
        },
      ],
    });
    expect(detected.errors).toEqual([]);
    expect(detected.servers).toEqual([
      {
        source: "local",
        slug: "howtale",
        name: "HowTale",
        server: {
          name: "HowTale",
          command: "C:\\Program Files\\HowTale\\howtale.exe",
          args: ["mcp"],
        },
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/u),
      },
      {
        source: "lan",
        slug: "hearth",
        name: "Hearth",
        host: "kitchen.local",
        origin: "http://192.168.1.20:8420",
        url: "http://192.168.1.20:8420/mcp",
        connect: "pairing",
      },
      {
        source: "lan",
        slug: "mimorii",
        name: "Mimorii",
        host: "status.lan",
        origin: "https://status.lan",
        url: "https://status.lan/mcp",
        connect: "oauth",
      },
    ]);
  });

  it("hides a paired app that is already connected", async () => {
    await writeFile(
      join(directory, "mcp.json"),
      JSON.stringify({
        schemaVersion: 1,
        servers: [
          {
            id: "hearth",
            preset: "hearth",
            enabled: true,
            transport: {
              type: "streamable-http",
              url: "http://192.168.1.21:8420/mcp",
            },
          },
        ],
      }),
    );
    const detected = await detectServers({ browse: async () => [hearth] });
    expect(detected.servers).toEqual([]);
  });

  it("reports an unreadable discovery file without hiding LAN servers", async () => {
    await registerLocalServer("milun", {
      name: "Milun",
      url: "http://127.0.0.1:47321/mcp",
    });
    const path = join(directory, "PurePortal", "mcp-servers.json");
    await writeFile(path, "{");
    const detected = await detectServers({ browse: async () => [hearth] });
    expect(detected.errors).toHaveLength(1);
    expect(detected.servers.map((server) => server.slug)).toEqual(["hearth"]);
  });
});

describe("connectLocalServer", () => {
  it("adds the approved command and hides it from Detected", async () => {
    await registerLocalServer("howtale", {
      name: "HowTale",
      command: "howtale",
      args: ["mcp"],
    });
    const [detected] = (await detectServers({ browse: async () => [] }))
      .servers;
    if (detected?.source !== "local") throw new Error("Expected HowTale.");
    await connectLocalServer("howtale", detected.fingerprint);
    expect(await readUserServers()).toEqual([
      {
        id: "howtale",
        title: "HowTale",
        enabled: true,
        transport: { type: "stdio", command: "howtale", args: ["mcp"] },
      },
    ]);
    expect((await detectServers({ browse: async () => [] })).servers).toEqual(
      [],
    );
  });

  it("refuses a command that changed after approval", async () => {
    await registerLocalServer("howtale", {
      name: "HowTale",
      command: "howtale",
      args: ["mcp"],
    });
    const [detected] = (await detectServers({ browse: async () => [] }))
      .servers;
    if (detected?.source !== "local") throw new Error("Expected HowTale.");
    await registerLocalServer("howtale", {
      name: "HowTale",
      command: "other",
      args: ["mcp"],
    });
    await expect(
      connectLocalServer("howtale", detected.fingerprint),
    ).rejects.toThrow("HowTale changed. Review it again.");
  });

  it("adds a loopback URL entry as a remote server", async () => {
    await registerLocalServer("milun", {
      name: "Milun",
      url: "http://127.0.0.1:47321/mcp",
    });
    const [detected] = (await detectServers({ browse: async () => [] }))
      .servers;
    if (detected?.source !== "local") throw new Error("Expected Milun.");
    await connectLocalServer("milun", detected.fingerprint);
    expect(await readUserServers()).toEqual([
      {
        id: "milun",
        title: "Milun",
        enabled: true,
        transport: {
          type: "streamable-http",
          url: "http://127.0.0.1:47321/mcp",
        },
      },
    ]);
  });
});
