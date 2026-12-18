import { implement } from "@orpc/server";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { notificationSettingsContract } from "../../contract/notification-settings";
import type { CloudActor } from "../../lib/cloud-contract";
import { inboxKinds } from "../../lib/cloud-inbox-contract";
import { notificationChannels } from "../../lib/notification-preferences";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors } from "../pureportal/context";

export function notificationSettingsRouter(runtime: CloudRuntime) {
  const api = implement(notificationSettingsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const settings = runtime.notifications.settings;
  const read = async (actor: CloudActor) => {
    const current = await settings.get(actor);
    return {
      ...current,
      preferences: inboxKinds.flatMap((kind) =>
        notificationChannels.map((channel) => ({
          kind,
          channel,
          enabled: current.preferences[kind][channel],
        })),
      ),
    };
  };
  return implement(notificationSettingsContract)
    .$context<ApiContext>()
    .router({
      get: api.get.handler(({ context }) => read(cloudActorOf(context))),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        for (const preference of input.preferences ?? [])
          await settings.setPreference(actor, preference);
        if (input.schedule) await settings.setSchedule(actor, input.schedule);
        if (input.chatWebhookUrl !== undefined)
          await settings.setChatTarget(actor, input.chatWebhookUrl);
        return read(actor);
      }),
      getPushKey: api.getPushKey.handler(({ context }) =>
        settings.pushKey(cloudActorOf(context)),
      ),
      addPushDevice: api.addPushDevice.handler(async ({ input, context }) => {
        const device = await settings.addDevice(cloudActorOf(context), input);
        setLocation(context, `/api/v1/push-devices/${device.id}`);
        return device;
      }),
      removePushDevice: api.removePushDevice.handler(
        async ({ input, context }) => {
          await settings.removeDevice(cloudActorOf(context), input.deviceId);
        },
      ),
    });
}
