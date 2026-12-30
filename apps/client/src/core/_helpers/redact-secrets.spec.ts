import { describe, expect, it } from "vitest";
import { redactSecrets } from "./redact-secrets.ts";

describe("redactSecrets", () => {
  it.each([
    ["DB_PASSWORD=hunter2-prod", "DB_PASSWORD=<redacted>"],
    ['{"apiKey":"abcd1234efgh"}', '{"apiKey":"<redacted>"}'],
    [
      String.raw`{\"password\":\"hunter2x\"}`,
      String.raw`{\"password\":\"<redacted>\"}`,
    ],
    ["GITHUB_TOKEN: abcdef123456", "GITHUB_TOKEN: <redacted>"],
    ["postgres://app:s3cr3t@db/main", "postgres://app:<redacted>@db/main"],
    [
      "Authorization: Bearer abcdefghijkl.mnop",
      "Authorization: Bearer <redacted>",
    ],
    ["key sk-ant-REDACTED-1234567890abcd", "key <redacted>"],
    [
      "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\nafter",
      "<redacted>\nafter",
    ],
  ])("hides the secret in %s", (text, expected) => {
    expect(redactSecrets(text)).toBe(expected);
  });

  it.each([
    "12 tokens used, 4 passwords checked",
    "tokens: 41522",
    "password: string;",
    "const token = readToken(input);",
    "API_KEY=$OPENAI_API_KEY",
    "https://example.com:8080/path",
    "The password field: required",
  ])("keeps %s", (text) => {
    expect(redactSecrets(text)).toBe(text);
  });
});
