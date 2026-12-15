import { parseIntegrationDeepLink } from "./integration-deep-link";

describe("parseIntegrationDeepLink", () => {
  it("reads the integration and its origin", () => {
    expect(
      parseIntegrationDeepLink(
        "machdoch://integrations/add?integration=mimorii&url=https%3A%2F%2Fstatus.example.com",
      ),
    ).toEqual({ slug: "mimorii", origin: "https://status.example.com" });
    expect(
      parseIntegrationDeepLink(
        "machdoch://integrations/add?integration=mimorii&url=http%3A%2F%2F127.0.0.1%3A4460",
      ),
    ).toEqual({ slug: "mimorii", origin: "http://127.0.0.1:4460" });
    expect(
      parseIntegrationDeepLink(
        "machdoch://integrations/add?integration=mimorii",
      ),
    ).toEqual({ slug: "mimorii", origin: null });
  });

  it("ignores other links, unknown integrations and unsafe origins", () => {
    expect(
      parseIntegrationDeepLink(
        "machdoch://integrations/remove?integration=mimorii",
      ),
    ).toBeNull();
    expect(
      parseIntegrationDeepLink(
        "machdoch://integrations/add?integration=unknown&url=https%3A%2F%2Fx.example",
      ),
    ).toBeNull();
    expect(
      parseIntegrationDeepLink(
        "machdoch://integrations/add?integration=mimorii&url=http%3A%2F%2Fstatus.example.com",
      ),
    ).toBeNull();
    expect(parseIntegrationDeepLink("https://integrations/add")).toBeNull();
  });
});
