import { implement } from "@orpc/server";
import { guard, type ApiContext } from "@pureportal/api";
import { emailSettingsContract } from "../../contract/email-settings";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
} from "../pureportal/context";

export function emailSettingsRouter(runtime: CloudRuntime) {
  const api = implement(emailSettingsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const email = runtime.emailSettings;
  const revisionOf = async (context: ApiContext) =>
    expectedRevision(
      context,
      (await email.get(cloudActorOf(context))).settings?.revision ?? 0,
    );
  return implement(emailSettingsContract)
    .$context<ApiContext>()
    .router({
      get: api.get.handler(({ context }) => email.get(cloudActorOf(context))),
      update: api.update.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        await email.save(actor, commandKey(context), {
          ...input,
          revision: await revisionOf(context),
        });
        return email.get(actor);
      }),
      check: api.check.handler(async ({ context, signal }) => {
        await email.checkConnection(
          cloudActorOf(context),
          await revisionOf(context),
          signal,
        );
        return { verified: true };
      }),
    });
}
