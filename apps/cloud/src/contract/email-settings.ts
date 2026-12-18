import { operation } from "@pureportal/api";
import * as z from "zod";
import { emailSettingsInputSchema } from "../lib/cloud-email-contract";

const TAG = "Email";
const AREA = "settings";

const credentials = "SMTP credentials are entered in settings.";
const security = z.enum(["tls", "starttls"]);

export const emailSettings = z.object({
  settings: z
    .object({
      host: z.string(),
      port: z.number().int(),
      security,
      tlsName: z.string().nullable(),
      username: z.string().nullable(),
      from: z.string(),
      enabled: z.boolean(),
      hasPassword: z.boolean(),
      revision: z.number().int(),
    })
    .nullable(),
  credentialStorageAvailable: z.boolean(),
});

export const emailSettingsContract = {
  get: operation({
    method: "GET",
    path: "/email-settings",
    operationId: "get_email_settings",
    summary: "Get email settings",
    description:
      "Returns the SMTP server that sends sign-in and notification email. Passwords are never returned.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(emailSettings),
  update: operation({
    method: "PUT",
    path: "/email-settings",
    operationId: "update_email_settings",
    summary: "Set email settings",
    description:
      "Replaces the SMTP settings. Leave out password to keep the stored one.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: credentials,
    access: "session",
  })
    .input(emailSettingsInputSchema.omit({ revision: true }))
    .output(emailSettings),
  check: operation({
    method: "POST",
    path: "/email-settings/check",
    operationId: "check_email_connection",
    summary: "Check the email connection",
    description: "Connects to the SMTP server with the stored settings.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: credentials,
    access: "session",
  })
    .input(z.object({}))
    .output(z.object({ verified: z.boolean() })),
};
