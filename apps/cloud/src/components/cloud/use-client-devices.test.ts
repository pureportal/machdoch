import { expect, it } from "vitest";
import type { ClientDevice } from "@/lib/client-access";
import { sortDevices } from "./use-client-devices";

it("lists usable clients online first by name", () => {
  const device = (
    displayName: string,
    status: ClientDevice["status"],
  ): ClientDevice => ({
    instanceId: displayName,
    displayName,
    status,
    usable: status !== "revoked",
  });
  expect(
    sortDevices([
      device("Laptop 10", "offline"),
      device("Laptop 2", "online"),
      device("Build box", "revoked"),
      device("Laptop 9", "online"),
      device("Desk", "offline"),
    ]).map((entry) => entry.displayName),
  ).toEqual(["Laptop 2", "Laptop 9", "Desk", "Laptop 10"]);
});
