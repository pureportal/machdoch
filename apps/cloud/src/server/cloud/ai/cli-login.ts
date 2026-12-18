import {
  AiError,
  providerStatus,
  startCliSignIn,
  type AiConnection,
  type AiSignIn,
} from "@pureportal/ai";
import type {
  CloudCliLogin,
  CloudCliProvider,
} from "@machdoch/fleet-protocol/cloud-providers";
import type { CloudActor } from "../../../lib/cloud-contract";
import { CloudError } from "../access";
import { kitCliProviders } from "./cli-connection";
import type { CloudAiProviders } from "./providers";

const loginTimeoutMs = 30 * 60_000;
const promptWaitMs = 15_000;

const signedOut: CloudCliLogin = {
  state: "signed-out",
  account: null,
  url: null,
  code: null,
  acceptsCode: false,
  message: null,
};

interface CliTarget {
  provider: CloudCliProvider;
  connection: AiConnection;
}

interface LoginSession {
  signIn: AiSignIn | null;
  login: CloudCliLogin;
}

function failed(error: unknown): CloudCliLogin {
  return {
    ...signedOut,
    state: "failed",
    message:
      error instanceof AiError
        ? error.message.slice(0, 300)
        : "Sign-in did not complete.",
  };
}

async function signedInLogin(target: CliTarget): Promise<CloudCliLogin | null> {
  const status = await providerStatus(
    kitCliProviders[target.provider],
    target.connection,
  );
  return status.signedIn
    ? {
        ...signedOut,
        state: "signed-in",
        account: status.account ?? status.plan,
      }
    : null;
}

export class CloudCliLogins {
  private readonly sessions = new Map<string, LoginSession>();

  constructor(private readonly providers: CloudAiProviders) {}

  async get(actor: CloudActor, id: string): Promise<CloudCliLogin> {
    const target = await this.providers.cliProvider(actor, id);
    const session = this.sessions.get(this.key(actor, id));
    if (session?.login.state === "waiting") return session.login;
    return (await signedInLogin(target)) ?? session?.login ?? signedOut;
  }

  async start(actor: CloudActor, id: string): Promise<CloudCliLogin> {
    const target = await this.providers.cliProvider(actor, id);
    const key = this.key(actor, id);
    this.stop(key);
    const session: LoginSession = {
      signIn: null,
      login: { ...signedOut, state: "waiting" },
    };
    this.sessions.set(key, session);
    try {
      session.signIn = await startCliSignIn(
        kitCliProviders[target.provider],
        target.connection,
        { timeoutMs: loginTimeoutMs },
      );
    } catch (error) {
      session.login = failed(error);
      return session.login;
    }
    const { prompt, completed } = session.signIn;
    const prompted = prompt.then((shown) => {
      if (session.login.state === "waiting")
        session.login = {
          ...session.login,
          url: shown.url,
          code: shown.code,
          acceptsCode: shown.needsCode,
        };
    });
    void completed.then(
      () => this.settle(target, session),
      (error: unknown) => {
        if (session.login.state === "waiting") session.login = failed(error);
      },
    );
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      prompted.catch(() => undefined),
      completed.catch(() => undefined),
      new Promise((resolve) => {
        timer = setTimeout(resolve, promptWaitMs);
      }),
    ]);
    clearTimeout(timer);
    return session.login;
  }

  async submitCode(
    actor: CloudActor,
    id: string,
    code: string,
  ): Promise<CloudCliLogin> {
    await this.providers.cliProvider(actor, id);
    const session = this.sessions.get(this.key(actor, id));
    if (
      session?.login.state !== "waiting" ||
      !session.login.acceptsCode ||
      !session.signIn
    )
      throw new CloudError(
        409,
        "cli_login_inactive",
        "Start the sign-in again before entering a code.",
      );
    try {
      session.signIn.submitCode(code);
    } catch (error) {
      throw new CloudError(
        422,
        "cli_login_code",
        error instanceof AiError ? error.message : "Paste the code again.",
      );
    }
    await this.waitWhile(() => session.login.state === "waiting", promptWaitMs);
    return session.login.state === "waiting"
      ? session.login
      : this.get(actor, id);
  }

  async cancel(actor: CloudActor, id: string): Promise<CloudCliLogin> {
    await this.providers.cliProvider(actor, id);
    this.stop(this.key(actor, id));
    return this.get(actor, id);
  }

  close(): void {
    for (const key of [...this.sessions.keys()]) this.stop(key);
  }

  private key(actor: CloudActor, id: string): string {
    return `${actor.organizationId}/${id}`;
  }

  private stop(key: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    session.signIn?.cancel();
  }

  private async settle(
    target: CliTarget,
    session: LoginSession,
  ): Promise<void> {
    if (session.login.state !== "waiting") return;
    const login = await signedInLogin(target).catch(() => null);
    if (session.login.state === "waiting")
      session.login = login ?? failed(null);
  }

  private async waitWhile(
    pending: () => boolean,
    timeoutMs: number,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (pending() && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
