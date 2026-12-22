import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";
import {
  channelInputSchema,
  channelMediaFormats,
  emojiPolicies,
  productInputSchema,
  redditPostTypes,
  socialAppInputSchema,
  socialNetworks,
  webhookFormats,
} from "../lib/cloud-release-contract";
import { optionalFields, queryFlag, UNTRUSTED } from "./shared";

const TAG = "Products";
const AREA = "releases";
const credentials =
  "App credentials are entered in the browser and never pass through an agent.";

const productId = cloudId.describe(
  "Product ID. Find products with list_products.",
);
const channelId = cloudId.describe(
  "Channel ID. Channels are listed on get_product.",
);
const accountId = cloudId.describe(
  "Social account ID. Find accounts with list_social_accounts.",
);
const network = z.enum(socialNetworks);
const count = z.number().int();
const timestamp = z.iso.datetime();
const untrusted = z.string().describe(UNTRUSTED);

export const brand = z.object({
  primary: z.string(),
  accent: z.string(),
  background: z.string(),
  foreground: z.string(),
});

export const product = z.object({
  id,
  revision: count,
  archived: z.boolean(),
  name: z.string(),
  key: z.string(),
  tagline: untrusted,
  description: untrusted,
  website: z.string().nullable(),
  voice: untrusted,
  audience: untrusted,
  hashtags: z.array(z.string()),
  callToAction: untrusted,
  brand,
  logoMediaId: id.nullable(),
  teamIds: z.array(id),
  captureBrief: untrusted,
  visualStyle: untrusted,
  video: z.object({ introMs: count, outroMs: count }),
  membersCanPublish: z.boolean(),
  channelCount: count,
  releaseCount: count,
  createdAt: timestamp,
});

const channelFields = {
  id,
  productId: id,
  revision: count,
  position: count,
  accountName: z.string().nullable(),
  name: z.string(),
  rules: z.object({
    tone: untrusted,
    maxLength: count,
    hashtags: z.boolean(),
    emoji: z.enum(emojiPolicies),
    includeLink: z.boolean(),
    media: z.enum(channelMediaFormats),
    instructions: untrusted,
  }),
  requiresApproval: z.boolean(),
  enabled: z.boolean(),
};

export const channel = z.discriminatedUnion("kind", [
  z.object({
    ...channelFields,
    kind: z.literal("linkedin"),
    accountId: id,
    authorUrn: z.string(),
    authorName: z.string(),
  }),
  z.object({
    ...channelFields,
    kind: z.literal("reddit"),
    accountId: id,
    subreddits: z.array(
      z.object({
        name: z.string(),
        flairId: z.string().nullable(),
        flairText: untrusted.nullable(),
        postType: z.enum(redditPostTypes),
      }),
    ),
  }),
  z.object({
    ...channelFields,
    kind: z.literal("webhook"),
    webhookHost: z.string(),
    format: z.enum(webhookFormats),
  }),
]);

const socialApp = z.object({
  network,
  configured: z.boolean(),
  clientId: z.string().nullable(),
  organizationPages: z.boolean(),
  redirectUri: z.string(),
});

const socialAccount = z.object({
  id,
  network,
  name: z.string(),
  externalId: z.string(),
  connectedBy: z.string(),
  expiresAt: timestamp.nullable(),
  error: z.string().nullable(),
  createdAt: timestamp,
});

const productArchive = (archived: boolean) =>
  operation({
    method: "POST",
    path: `/products/{productId}/${archived ? "archive" : "restore"}`,
    operationId: `${archived ? "archive" : "restore"}_product`,
    summary: archived ? "Archive a product" : "Restore a product",
    description: archived
      ? "Hides a product from release planning. Its releases stay readable."
      : "Brings an archived product back to release planning.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ productId }))
    .output(product);

export const productsContract = {
  list: operation({
    method: "GET",
    path: "/products",
    operationId: "list_products",
    summary: "List products",
    description:
      "Lists the products that releases are announced for, with their voice and brand.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ archived: queryFlag.optional(), ...cursorQuery }))
    .output(page(product)),
  get: operation({
    method: "GET",
    path: "/products/{productId}",
    operationId: "get_product",
    summary: "Get a product",
    description:
      "Returns a product and the channels its releases are posted to.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ productId }))
    .output(z.object({ product, channels: z.array(channel) })),
  create: operation({
    method: "POST",
    path: "/products",
    operationId: "create_product",
    summary: "Create a product",
    description:
      "Adds a product that releases can be planned and announced for.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(productInputSchema)
    .output(product),
  update: operation({
    method: "PATCH",
    path: "/products/{productId}",
    operationId: "update_product",
    summary: "Edit a product",
    description:
      "Changes a product's details, voice or brand. Fields you leave out keep their value.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ productId, ...optionalFields(productInputSchema.shape) }))
    .output(product),
  archive: productArchive(true),
  restore: productArchive(false),
  createChannel: operation({
    method: "POST",
    path: "/products/{productId}/channels",
    operationId: "create_channel",
    summary: "Add a channel",
    description:
      "Adds a LinkedIn, Reddit or webhook channel that the product's releases are posted to.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
    scope: "mcp:execute",
    confirm: true,
    openWorld: true,
  })
    .input(z.object({ productId, channel: channelInputSchema }))
    .output(z.object({ channel })),
  updateChannel: operation({
    method: "PATCH",
    path: "/products/{productId}/channels/{channelId}",
    operationId: "update_channel",
    summary: "Edit a channel",
    description: "Replaces a channel's target and posting rules.",
    tag: TAG,
    area: AREA,
    scope: "mcp:execute",
    confirm: true,
    openWorld: true,
  })
    .input(z.object({ productId, channelId, channel: channelInputSchema }))
    .output(z.object({ channel })),
  deleteChannel: operation({
    method: "DELETE",
    path: "/products/{productId}/channels/{channelId}",
    operationId: "delete_channel",
    summary: "Remove a channel",
    description: "Stops posting the product's releases to this channel.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
  })
    .input(z.object({ productId, channelId }))
    .output(z.void()),
  listSocialApps: operation({
    method: "GET",
    path: "/social-apps",
    operationId: "list_social_apps",
    summary: "List social network apps",
    description:
      "Shows which LinkedIn and Reddit apps are set up for connecting accounts.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object(cursorQuery))
    .output(page(socialApp)),
  updateSocialApp: operation({
    method: "PATCH",
    path: "/social-apps/{network}",
    operationId: "update_social_app",
    summary: "Set up a social network app",
    description: "Stores the app credentials used to connect accounts.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: credentials,
    access: "session",
  })
    .input(socialAppInputSchema.extend({ network }))
    .output(socialApp),
  listSocialAccounts: operation({
    method: "GET",
    path: "/social-accounts",
    operationId: "list_social_accounts",
    summary: "List social accounts",
    description: "Lists the connected LinkedIn and Reddit accounts.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object(cursorQuery))
    .output(page(socialAccount)),
  deleteSocialAccount: operation({
    method: "DELETE",
    path: "/social-accounts/{accountId}",
    operationId: "delete_social_account",
    summary: "Disconnect a social account",
    description:
      "Removes a connected account. Channels that post with it must move first.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
    destructive: true,
  })
    .input(z.object({ accountId }))
    .output(z.void()),
  listSocialTargets: operation({
    method: "GET",
    path: "/social-accounts/{accountId}/targets",
    operationId: "list_social_targets",
    summary: "List LinkedIn authors",
    description: "Lists the profile and pages a LinkedIn account can post as.",
    tag: TAG,
    area: AREA,
    openWorld: true,
  })
    .input(z.object({ accountId, ...cursorQuery }))
    .output(
      page(
        z.object({
          urn: z.string(),
          name: z.string(),
          kind: z.enum(["person", "organization"]),
        }),
      ),
    ),
  listSubredditFlairs: operation({
    method: "GET",
    path: "/social-accounts/{accountId}/flairs",
    operationId: "list_subreddit_flairs",
    summary: "List subreddit flairs",
    description: "Lists the post flairs a subreddit offers.",
    tag: TAG,
    area: AREA,
    openWorld: true,
  })
    .input(
      z.object({
        accountId,
        subreddit: z
          .string()
          .max(21)
          .regex(/^[A-Za-z0-9_]{2,21}$/u)
          .describe("Subreddit name without r/."),
        ...cursorQuery,
      }),
    )
    .output(page(z.object({ id: z.string(), text: untrusted }))),
};
