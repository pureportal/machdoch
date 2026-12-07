export const dynamic = "force-dynamic";

export function GET(): Response {
  const expires = new Date(
    Date.UTC(new Date().getUTCFullYear() + 1, 0, 1),
  ).toISOString();
  const body = [
    "Contact: mailto:security@pureportal.io",
    `Expires: ${expires}`,
    "Preferred-Languages: de, en",
    "Policy: https://account.pureportal.io/legal/security",
    "",
  ].join("\n");
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
