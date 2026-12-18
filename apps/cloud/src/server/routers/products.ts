import { implement } from "@orpc/server";
import {
  ApiError,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import * as z from "zod";
import { productsContract } from "../../contract/products";
import { productInputSchema } from "../../lib/cloud-release-contract";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

const productFields = z.object(productInputSchema.shape);

export function productsRouter(runtime: CloudRuntime) {
  const api = implement(productsContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { products, social } = runtime.releases;
  const read = async (context: ApiContext, productId: string) => {
    const detail = await products.get(cloudActorOf(context), productId);
    setEtag(context, revisionEtag(detail.product.revision));
    return detail;
  };
  const readChannel = async (
    context: ApiContext,
    productId: string,
    channelId: string,
  ) => {
    const channel = (
      await products.get(cloudActorOf(context), productId)
    ).channels.find((entry) => entry.id === channelId);
    if (!channel) throw new ApiError("not_found", "Channel is unavailable.");
    setEtag(context, revisionEtag(channel.revision));
    return channel;
  };
  const setArchived =
    (archived: boolean) =>
    async ({
      input,
      context,
    }: {
      input: { productId: string };
      context: ApiContext;
    }) => {
      const current = await read(context, input.productId);
      await products.archive(cloudActorOf(context), input.productId, {
        revision: expectedRevision(context, current.product.revision),
        archived,
      });
      return (await read(context, input.productId)).product;
    };
  const socialApp = async (context: ApiContext, network: string) => {
    const app = (await social.apps(cloudActorOf(context))).find(
      (entry) => entry.network === network,
    );
    if (!app) throw new ApiError("not_found", "Network is unavailable.");
    return app;
  };
  return implement(productsContract)
    .$context<ApiContext>()
    .router({
      list: api.list.handler(async ({ input, context }) =>
        pageOfList(
          await products.list(cloudActorOf(context), input.archived ?? false),
          input,
        ),
      ),
      get: api.get.handler(({ input, context }) =>
        read(context, input.productId),
      ),
      create: api.create.handler(async ({ input, context }) => {
        const { id } = await products.create(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/products/${id}`);
        return (await read(context, id)).product;
      }),
      update: api.update.handler(
        async ({ input: { productId, ...input }, context }) => {
          const { product: current } = await read(context, productId);
          await products.update(
            cloudActorOf(context),
            commandKey(context),
            productId,
            {
              revision: expectedRevision(context, current.revision),
              product: productFields.parse({ ...current, ...input }),
            },
          );
          return (await read(context, productId)).product;
        },
      ),
      archive: api.archive.handler(setArchived(true)),
      restore: api.restore.handler(setArchived(false)),
      createChannel: api.createChannel.handler(async ({ input, context }) => {
        const { id } = await products.createChannel(
          cloudActorOf(context),
          commandKey(context),
          input.productId,
          input.channel,
        );
        setLocation(
          context,
          `/api/v1/products/${input.productId}/channels/${id}`,
        );
        return { channel: await readChannel(context, input.productId, id) };
      }),
      updateChannel: api.updateChannel.handler(async ({ input, context }) => {
        const current = await readChannel(
          context,
          input.productId,
          input.channelId,
        );
        await products.updateChannel(
          cloudActorOf(context),
          commandKey(context),
          input.channelId,
          {
            revision: expectedRevision(context, current.revision),
            channel: input.channel,
          },
        );
        return {
          channel: await readChannel(context, input.productId, input.channelId),
        };
      }),
      deleteChannel: api.deleteChannel.handler(async ({ input, context }) => {
        await readChannel(context, input.productId, input.channelId);
        await products.removeChannel(cloudActorOf(context), input.channelId);
      }),
      listSocialApps: api.listSocialApps.handler(async ({ input, context }) =>
        pageOfList(await social.apps(cloudActorOf(context)), input),
      ),
      updateSocialApp: api.updateSocialApp.handler(
        async ({ input: { network, ...input }, context }) => {
          await social.setApp(cloudActorOf(context), network, input);
          return socialApp(context, network);
        },
      ),
      listSocialAccounts: api.listSocialAccounts.handler(
        async ({ input, context }) =>
          pageOfList(await social.accounts(cloudActorOf(context)), input),
      ),
      deleteSocialAccount: api.deleteSocialAccount.handler(
        async ({ input, context }) => {
          await social.removeAccount(cloudActorOf(context), input.accountId);
        },
      ),
      listSocialTargets: api.listSocialTargets.handler(
        async ({ input, context }) =>
          pageOfList(
            await social.targets(cloudActorOf(context), input.accountId),
            input,
          ),
      ),
      listSubredditFlairs: api.listSubredditFlairs.handler(
        async ({ input, context }) =>
          pageOfList(
            await social.flairs(
              cloudActorOf(context),
              input.accountId,
              input.subreddit,
            ),
            input,
          ),
      ),
    });
}
