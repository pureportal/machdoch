const REDACTED = "<redacted>";

const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gu;
const URL_PASSWORD =
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'\\]*:)[^\s/@"'\\]+(?=@)/giu;
const AUTHORIZATION = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu;
const KNOWN_TOKEN =
  /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[opsur]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abeoprs]-[A-Za-z0-9-]{10,}|A(?:KIA|SIA)[A-Z0-9]{16}|AIza[\w-]{30,}|npm_[A-Za-z0-9]{30,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})/gu;
const SECRET_ASSIGNMENT =
  /((?:pass(?:word|wd|phrase)|secret|(?:api|access|private|secret|client|auth|signing|encryption)[_-]?(?:key|token|secret)|credentials?|[a-z0-9]+_token|(?<![a-z])(?:token|pwd))\\?["']?\s*(?:=|:(?!\/\/))\s*)(\\?["'])?([^\s"'\\,;}]{4,})/giu;

/** Values that name or fetch a secret instead of being one. */
const isReference = (value: string): boolean =>
  /^(?:<|\$|%|\*+$|(?:process|import|env|string|number|boolean|null|true|false|undefined|unknown|none|required)\b)/iu.test(
    value,
  ) || /[()[\]{]/u.test(value);

/** Hides credentials in text that is passed on as evidence or saved. */
export const redactSecrets = (text: string): string =>
  text
    .replace(PRIVATE_KEY, REDACTED)
    .replace(URL_PASSWORD, `$1${REDACTED}`)
    .replace(AUTHORIZATION, `$1 ${REDACTED}`)
    .replace(KNOWN_TOKEN, REDACTED)
    .replace(
      SECRET_ASSIGNMENT,
      (match, name: string, quote: string | undefined, value: string) =>
        isReference(value) ? match : `${name}${quote ?? ""}${REDACTED}`,
    );
