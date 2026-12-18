import { id, operation } from "@pureportal/api";
import * as z from "zod";
import { inboxKinds } from "../lib/cloud-inbox-contract";
import { cloudId } from "../lib/cloud-contract";
import {
  chatTargetSchema,
  notificationChannels,
  notificationPreferenceUpdateSchema,
  notificationScheduleSchema,
  pushSubscriptionSchema,
} from "../lib/notification-preferences";

const TAG = "Notifications";
const AREA = "notifications";

const browserOnly =
  "Browser push subscriptions are created by the web app's service worker.";

const preference = z.object({
  kind: z.enum(inboxKinds),
  channel: z.enum(notificationChannels),
  enabled: z.boolean(),
});

const device = z.object({
  id,
  label: z.string(),
  createdAt: z.iso.datetime(),
});

export const notificationSettings = z.object({
  preferences: z.array(preference),
  schedule: z.object({
    snoozedUntil: z.iso.datetime({ offset: true }).nullable(),
    quietHours: z
      .object({
        start: z.number().int().describe("Minutes after midnight."),
        end: z.number().int().describe("Minutes after midnight."),
      })
      .nullable(),
    timeZone: z.string(),
  }),
  chatHost: z
    .string()
    .nullable()
    .describe("Host of the Slack or Teams webhook, when one is set."),
  emailAvailable: z.boolean(),
  devices: z.array(device),
});

export const notificationSettingsContract = {
  get: operation({
    method: "GET",
    path: "/notification-settings",
    operationId: "get_notification_settings",
    summary: "Get your notification settings",
    description:
      "Returns which events reach you on which channel, your snooze and quiet hours, your chat webhook and your push devices.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(notificationSettings),
  update: operation({
    method: "PATCH",
    path: "/notification-settings",
    operationId: "update_notification_settings",
    summary: "Change your notification settings",
    description:
      "Turns events on or off per channel, snoozes notifications or sets quiet hours, or sets the Slack or Teams webhook. Fields left out keep their value; chatWebhookUrl null removes the webhook.",
    tag: TAG,
    area: AREA,
    synonyms: ["mute", "snooze", "do not disturb"],
  })
    .input(
      z.object({
        preferences: z
          .array(notificationPreferenceUpdateSchema)
          .max(inboxKinds.length * notificationChannels.length)
          .optional(),
        schedule: notificationScheduleSchema.optional(),
        chatWebhookUrl: chatTargetSchema.shape.url.optional(),
      }),
    )
    .output(notificationSettings),
  getPushKey: operation({
    method: "GET",
    path: "/push-devices/public-key",
    operationId: "get_push_public_key",
    summary: "Get the push public key",
    description: "Returns the VAPID public key for browser push subscriptions.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(z.object({}))
    .output(z.object({ publicKey: z.string() })),
  addPushDevice: operation({
    method: "POST",
    path: "/push-devices",
    operationId: "add_push_device",
    summary: "Add a push device",
    description: "Registers this browser for push notifications.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    mcp: "excluded",
    reason: browserOnly,
    access: "session",
  })
    .input(pushSubscriptionSchema)
    .output(device),
  removePushDevice: operation({
    method: "DELETE",
    path: "/push-devices/{deviceId}",
    operationId: "remove_push_device",
    summary: "Remove a push device",
    description: "Stops push notifications to one of your devices.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(
      z.object({
        deviceId: cloudId.describe("Device ID from get_notification_settings."),
      }),
    )
    .output(z.void()),
};
