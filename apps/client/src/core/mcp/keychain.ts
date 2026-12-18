import { spawn } from "node:child_process";

const SERVICE = "machdoch.mcp";
const ACCOUNT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
const NOT_FOUND_EXIT_CODE = 3;
const KEYCHAIN_TIMEOUT_MS = 60_000;

const WINDOWS_VAULT =
  "$ErrorActionPreference='Stop';[void][Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime];$vault=New-Object Windows.Security.Credentials.PasswordVault;";

interface KeychainCommand {
  command: string;
  args: string[];
  input?: string;
}

interface KeychainResult {
  code: number;
  stdout: string;
  stderr: string;
}

interface KeychainCommands {
  read: KeychainCommand;
  save: (secret: string) => KeychainCommand;
  remove: KeychainCommand;
}

const powershell = (script: string, input?: string): KeychainCommand => ({
  command: "powershell.exe",
  args: [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `${script};exit 0`,
  ],
  ...(input === undefined ? {} : { input }),
});

const windowsCommands = (account: string): KeychainCommands => {
  const find = `${WINDOWS_VAULT}$found=$null;try{$found=$vault.Retrieve('${SERVICE}','${account}')}catch{if($_.Exception.GetBaseException().HResult -ne -2147023728){throw}};`;
  return {
    read: powershell(
      `${find}if($null -eq $found){exit ${NOT_FOUND_EXIT_CODE}};$found.RetrievePassword();[Console]::Out.Write($found.Password)`,
    ),
    save: (secret) =>
      powershell(
        `${find}if($null -ne $found){$vault.Remove($found)};$vault.Add((New-Object Windows.Security.Credentials.PasswordCredential('${SERVICE}','${account}',[Console]::In.ReadToEnd().Trim())))`,
        secret,
      ),
    remove: powershell(`${find}if($null -ne $found){$vault.Remove($found)}`),
  };
};

const linuxCommands = (account: string): KeychainCommands => {
  const attributes = ["service", SERVICE, "account", account];
  return {
    read: { command: "secret-tool", args: ["lookup", ...attributes] },
    save: (secret) => ({
      command: "secret-tool",
      args: ["store", "--label", `Machdoch ${account}`, ...attributes],
      input: secret,
    }),
    remove: { command: "secret-tool", args: ["clear", ...attributes] },
  };
};

const keychainCommands = (account: string): KeychainCommands => {
  if (!ACCOUNT_PATTERN.test(account))
    throw new Error(`${account} is not a keychain account name.`);
  if (process.platform === "win32") return windowsCommands(account);
  if (process.platform === "linux") return linuxCommands(account);
  throw new Error(
    "Machdoch keeps tokens only in the Windows or Linux keychain.",
  );
};

const run = ({
  command,
  args,
  input,
}: KeychainCommand): Promise<KeychainResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
      timeout: KEYCHAIN_TIMEOUT_MS,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.once("error", (error: NodeJS.ErrnoException) =>
      reject(
        error.code === "ENOENT"
          ? new Error(
              `${command} is missing, so Machdoch cannot use the system keychain.`,
            )
          : error,
      ),
    );
    child.once("close", (code) =>
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString("utf8").trim(),
        stderr: Buffer.concat(stderr).toString("utf8").trim(),
      }),
    );
    if (child.stdin) {
      child.stdin.once("error", reject);
      child.stdin.end(input);
    }
  });

const isMissing = (result: KeychainResult): boolean =>
  result.code === NOT_FOUND_EXIT_CODE ||
  (process.platform === "linux" && result.code === 1 && !result.stderr);

const keychainError = (action: string, result: KeychainResult): Error =>
  new Error(
    `The system keychain could not ${action} the token${result.stderr ? `: ${result.stderr}` : "."}`,
  );

export const readKeychainSecret = async (
  account: string,
): Promise<string | null> => {
  const result = await run(keychainCommands(account).read);
  if (result.code === 0 && result.stdout) return result.stdout;
  if (isMissing(result)) return null;
  throw keychainError("read", result);
};

export const saveKeychainSecret = async (
  account: string,
  secret: string,
): Promise<void> => {
  const result = await run(keychainCommands(account).save(secret));
  if (result.code !== 0) throw keychainError("save", result);
};

export const deleteKeychainSecret = async (account: string): Promise<void> => {
  const result = await run(keychainCommands(account).remove);
  if (result.code !== 0 && !isMissing(result))
    throw keychainError("delete", result);
};
