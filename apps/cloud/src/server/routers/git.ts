import { implement } from "@orpc/server";
import {
  ApiError,
  guard,
  setEtag,
  setLocation,
  type ApiContext,
} from "@pureportal/api";
import { gitContract } from "../../contract/git";
import { gitStatusEvents } from "../../lib/git-automation";
import type { GitProvider } from "../../lib/git-providers";
import type { CloudRuntime } from "../cloud/runtime";
import {
  cloudActorOf,
  cloudErrors,
  commandKey,
  expectedRevision,
  revisionEtag,
} from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function gitRouter(runtime: CloudRuntime) {
  const api = implement(gitContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const { connections, accounts, statusRules, reviewSettings, apps, oauth } =
    runtime.git;
  const connectionOf = async (context: ApiContext, connectionId: string) => {
    const connection = (
      await connections.get(cloudActorOf(context))
    ).connections.find((entry) => entry.id === connectionId);
    if (!connection)
      throw new ApiError("not_found", "This Git connection is unavailable.");
    return connection;
  };
  const accountOf = async (context: ApiContext, provider: GitProvider) =>
    (await accounts.get(cloudActorOf(context))).accounts[provider];
  return implement(gitContract)
    .$context<ApiContext>()
    .router({
      getSettings: api.getSettings.handler(({ context }) =>
        connections.get(cloudActorOf(context)),
      ),
      getReviewSettings: api.getReviewSettings.handler(async ({ context }) => {
        const settings = await reviewSettings.get(cloudActorOf(context));
        setEtag(context, revisionEtag(settings.revision));
        return settings;
      }),
      updateReviewSettings: api.updateReviewSettings.handler(
        async ({ input, context }) => {
          const actor = cloudActorOf(context);
          const current = await reviewSettings.get(actor);
          const settings = await reviewSettings.set(actor, {
            ...input,
            revision: expectedRevision(context, current.revision),
          });
          setEtag(context, revisionEtag(settings.revision));
          return settings;
        },
      ),
      updateStatusRules: api.updateStatusRules.handler(
        async ({ input: { teamId, ...rules }, context }) => {
          const actor = cloudActorOf(context);
          for (const event of gitStatusEvents) {
            const statusId = rules[event];
            if (statusId !== undefined)
              await statusRules.set(actor, { teamId, event, statusId });
          }
          const team = (await statusRules.list(actor)).find(
            (entry) => entry.team.id === teamId,
          );
          if (!team)
            throw new ApiError("not_found", "This team is unavailable.");
          return team;
        },
      ),
      listRepositories: api.listRepositories.handler(
        async ({ input, context }) =>
          pageOfList(
            await connections.repositories(cloudActorOf(context)),
            input,
          ),
      ),
      setRepositorySettings: api.setRepositorySettings.handler(
        async ({ input: { repositoryId, ...settings }, context }) => {
          await reviewSettings.setRepositorySettings(
            cloudActorOf(context),
            repositoryId,
            settings,
          );
          return settings;
        },
      ),
      removeRepository: api.removeRepository.handler(
        async ({ input, context }) => {
          await connections.removeRepository(
            cloudActorOf(context),
            input.repositoryId,
          );
        },
      ),
      createConnection: api.createConnection.handler(
        async ({ input: { provider, ...fields }, context }) => {
          const saved = await connections.connect(
            cloudActorOf(context),
            commandKey(context),
            provider,
            { ...fields, revision: 0 },
          );
          setLocation(context, `/api/v1/git-connections/${saved.id}`);
          return connectionOf(context, saved.id);
        },
      ),
      updateConnection: api.updateConnection.handler(
        async ({
          input: { connectionId, token, oauthClientSecret, ...changes },
          context,
        }) => {
          const current = await connectionOf(context, connectionId);
          await connections.connect(
            cloudActorOf(context),
            commandKey(context),
            current.provider,
            {
              connectionId,
              revision: expectedRevision(context, current.revision),
              apiUrl: changes.apiUrl ?? current.apiUrl,
              automate: changes.automate ?? current.automate,
              codeAccess: changes.codeAccess ?? current.codeAccess,
              oauthClientId:
                changes.oauthClientId === undefined
                  ? current.oauthClientId
                  : changes.oauthClientId,
              ...(token ? { token } : {}),
              ...(oauthClientSecret ? { oauthClientSecret } : {}),
            },
          );
          return connectionOf(context, connectionId);
        },
      ),
      deleteConnection: api.deleteConnection.handler(
        async ({ input: { connectionId }, context }) => {
          const current = await connectionOf(context, connectionId);
          await connections.disconnect(
            cloudActorOf(context),
            connectionId,
            expectedRevision(context, current.revision),
          );
        },
      ),
      syncConnection: api.syncConnection.handler(async ({ input, context }) => {
        await connections.requestSync(
          cloudActorOf(context),
          input.connectionId,
        );
        return {};
      }),
      listAvailableRepositories: api.listAvailableRepositories.handler(
        async ({ input, context }) =>
          pageOfList(
            await connections.available(
              cloudActorOf(context),
              input.connectionId,
            ),
            input,
          ),
      ),
      addRepository: api.addRepository.handler(async ({ input, context }) => {
        const actor = cloudActorOf(context);
        const { id } = await connections.addRepository(
          actor,
          input.connectionId,
          input.fullName,
        );
        setLocation(context, `/api/v1/git-repositories/${id}`);
        const added = (await connections.repositories(actor)).find(
          (entry) => entry.id === id,
        );
        if (!added)
          throw new ApiError("not_found", "This repository is unavailable.");
        return added;
      }),
      startGitHubAppSetup: api.startGitHubAppSetup.handler(
        ({ input, context }) => apps.start(cloudActorOf(context), input),
      ),
      getAccounts: api.getAccounts.handler(({ context }) =>
        accounts.get(cloudActorOf(context)),
      ),
      connectAccount: api.connectAccount.handler(
        async ({ input: { provider, ...fields }, context }) => {
          const current = await accountOf(context, provider);
          await accounts.connect(cloudActorOf(context), provider, {
            ...fields,
            revision: expectedRevision(context, current?.revision ?? 0),
          });
          const account = await accountOf(context, provider);
          if (!account)
            throw new ApiError("not_found", "This account is unavailable.");
          setLocation(context, `/api/v1/git-accounts/${provider}`);
          return account;
        },
      ),
      disconnectAccount: api.disconnectAccount.handler(
        async ({ input: { provider }, context }) => {
          const current = await accountOf(context, provider);
          if (!current)
            throw new ApiError("not_found", "This account is not linked.");
          await accounts.disconnect(
            cloudActorOf(context),
            provider,
            expectedRevision(context, current.revision),
          );
        },
      ),
      authorizeAccount: api.authorizeAccount.handler(({ input, context }) =>
        oauth.start(cloudActorOf(context), input.provider),
      ),
    });
}
