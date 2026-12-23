import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

export const ownerEmail = "owner@example.test";
const base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const authenticators = new Map();
const accounts = new WeakMap();

function totpCode(secret, step) {
  let bits = 0,
    value = 0;
  const bytes = [];
  for (const character of secret) {
    value = (value << 5) | base32Alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", Buffer.from(bytes))
    .update(counter)
    .digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(
    6,
    "0",
  );
}

async function nextCode(email) {
  const entry = authenticators.get(email);
  assert.ok(entry, `${email} has no authenticator app.`);
  const current = () => Math.floor(Date.now() / 30000);
  const step = Math.max(current(), entry.lastStep + 1);
  while (step > current() + 1)
    await new Promise((done) => setTimeout(done, 500));
  entry.lastStep = step;
  return totpCode(entry.secret, step);
}

function send(fixture, context, path, method, data) {
  return context.request.fetch(`${fixture.origin}/auth/${path}`, {
    method,
    headers: { Origin: fixture.origin },
    ...(data === undefined ? {} : { data }),
  });
}

async function expectOk(response, label) {
  assert.ok(
    response.ok(),
    `${label}: ${response.status()} ${await response.text()}`,
  );
  return response.status() === 204 ? null : response.json();
}

async function passSecondFactor(fixture, context, result) {
  if (result?.status !== "second_factor_required") return;
  await expectOk(
    await send(fixture, context, "second-factor/totp", "POST", {
      code: await nextCode(accounts.get(context)),
    }),
    "POST auth/second-factor/totp",
  );
}

export function isStepUpRequired(status, body) {
  return status === 403 && body?.error === "step_up_required";
}

export async function stepUp(fixture, context) {
  const result = await expectOk(
    await send(fixture, context, "step-up/password", "POST", {
      password: fixture.password,
    }),
    "POST auth/step-up/password",
  );
  await passSecondFactor(fixture, context, result);
}

export async function authApi(fixture, context, path, method = "POST", data) {
  let response = await send(fixture, context, path, method, data);
  if (
    isStepUpRequired(response.status(), await response.json().catch(() => null))
  ) {
    await stepUp(fixture, context);
    response = await send(fixture, context, path, method, data);
  }
  return expectOk(response, `${method} auth/${path}`);
}

export async function enrollAuthenticator(fixture, context) {
  const email = accounts.get(context);
  const { secret } = await authApi(fixture, context, "totp");
  authenticators.set(email, { secret, lastStep: 0 });
  await authApi(fixture, context, "totp/confirm", "POST", {
    code: await nextCode(email),
  });
}

export function setupToken(logs) {
  const match = /\/cloud\/setup#token=([\w-]+)/u.exec(logs);
  assert.ok(match, "The server printed no setup link.");
  return match[1];
}

export async function setUpOwner(fixture, context, token, name = "Owner") {
  await expectOk(
    await send(fixture, context, "setup", "POST", {
      token,
      email: ownerEmail,
      displayName: name,
      password: fixture.password,
    }),
    "POST auth/setup",
  );
  accounts.set(context, ownerEmail);
  await enrollAuthenticator(fixture, context);
}

export async function fillSetupForm(fixture, page, token, name = "Owner") {
  await page.getByLabel("Setup token", { exact: true }).fill(token);
  await page.getByLabel("Email address", { exact: true }).fill(ownerEmail);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Password", { exact: true }).fill(fixture.password);
}

export async function submitSetupForm(fixture, page) {
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page.waitForURL((url) => !url.pathname.startsWith("/cloud/setup"));
  accounts.set(page.context(), ownerEmail);
  await enrollAuthenticator(fixture, page.context());
}

export async function signIn(
  fixture,
  context,
  email,
  password = fixture.password,
) {
  const result = await expectOk(
    await send(fixture, context, "password/sign-in", "POST", {
      login: email,
      password,
    }),
    "POST auth/password/sign-in",
  );
  accounts.set(context, email);
  await passSecondFactor(fixture, context, result);
}

export async function signInPage(
  fixture,
  page,
  email,
  password = fixture.password,
) {
  await page.goto(`${fixture.origin}/cloud/sign-in`);
  await signInForm(fixture, page, email, password);
}

export async function signInForm(
  fixture,
  page,
  email,
  password = fixture.password,
) {
  await page
    .getByLabel("Email address or username", { exact: true })
    .fill(email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  accounts.set(page.context(), email);
  if (!authenticators.has(email)) return;
  await page
    .getByLabel("Authenticator code", { exact: true })
    .fill(await nextCode(email));
  await page.getByRole("button", { name: "Verify", exact: true }).click();
}

export async function acceptPasswordInvitation(
  fixture,
  context,
  invitation,
  name,
) {
  await expectOk(
    await send(fixture, context, "invitations/register", "POST", {
      token: new URLSearchParams(new URL(invitation.url).hash.slice(1)).get(
        "token",
      ),
      displayName: name,
      password: fixture.password,
    }),
    "POST auth/invitations/register",
  );
  accounts.set(context, invitation.email);
}
