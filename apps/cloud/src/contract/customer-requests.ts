import { cursorQuery, id, operation, page } from "@pureportal/api";
import * as z from "zod";
import { cloudId } from "../lib/cloud-contract";
import {
  customerInputSchema,
  requestChannels,
} from "../lib/cloud-customer-request-contract";
import { issueId, UNTRUSTED } from "./shared";

const TAG = "Customer requests";
const AREA = "customers";

const customerId = cloudId.describe(
  "Customer ID. Find customers with list_customers.",
);
const channel = z.enum(requestChannels);

export const customer = z.object({
  id,
  name: z.string(),
  domain: z.string().nullable(),
  requestCount: z.number().int(),
});

export const customerRequest = z.object({
  id,
  issueId: id,
  customerId: id.nullable(),
  customerName: z.string().nullable(),
  channel,
  requester: z.string().describe(UNTRUSTED),
  title: z.string().describe(UNTRUSTED),
  body: z.string().describe(UNTRUSTED),
  mentions: z.number().int(),
  createdAt: z.iso.datetime(),
  lastReceivedAt: z.iso.datetime(),
});

const channelState = z.object({
  channel,
  enabled: z.boolean(),
  configured: z.boolean(),
  rotatedAt: z.iso.datetime().nullable(),
});

export const requestIntake = z.object({
  teamId: id.nullable(),
  channels: z.array(channelState),
});

export const customerRequestsContract = {
  listCustomers: operation({
    method: "GET",
    path: "/customers",
    operationId: "list_customers",
    summary: "List customers",
    description:
      "Lists the customers that requests are linked to, with how many requests each sent.",
    tag: TAG,
    area: AREA,
    synonyms: ["clients", "accounts"],
  })
    .input(z.object(cursorQuery))
    .output(page(customer)),
  getCustomer: operation({
    method: "GET",
    path: "/customers/{customerId}",
    operationId: "get_customer",
    summary: "Get a customer",
    description: "Returns one customer.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ customerId }))
    .output(customer),
  createCustomer: operation({
    method: "POST",
    path: "/customers",
    operationId: "create_customer",
    summary: "Create a customer",
    description:
      "Adds a customer. Requests from email addresses on its domain are linked to it.",
    tag: TAG,
    area: AREA,
    successStatus: 201,
  })
    .input(customerInputSchema)
    .output(customer),
  deleteCustomer: operation({
    method: "DELETE",
    path: "/customers/{customerId}",
    operationId: "delete_customer",
    summary: "Delete a customer",
    description: "Deletes a customer. Its requests stay on their issues.",
    tag: TAG,
    area: AREA,
    successStatus: 204,
  })
    .input(z.object({ customerId }))
    .output(z.void()),
  listRequests: operation({
    method: "GET",
    path: "/customer-requests",
    operationId: "list_customer_requests",
    summary: "List an issue's customer requests",
    description:
      "Lists the customer requests that created or joined an issue, newest first.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ issueId, ...cursorQuery }))
    .output(page(customerRequest)),
  linkRequest: operation({
    method: "PATCH",
    path: "/customer-requests/{requestId}",
    operationId: "link_customer_request",
    summary: "Link a request to a customer",
    description:
      "Sets or clears the customer of a request. customerId null unlinks it.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        requestId: cloudId.describe(
          "Request ID. Find requests with list_customer_requests.",
        ),
        customerId: customerId.nullable(),
      }),
    )
    .output(customerRequest),
  getIntake: operation({
    method: "GET",
    path: "/intake-settings",
    operationId: "get_request_intake",
    summary: "Get request intake",
    description:
      "Returns the team that receives customer requests and the state of each intake channel.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(requestIntake),
  updateIntake: operation({
    method: "PUT",
    path: "/intake-settings",
    operationId: "update_request_intake",
    summary: "Choose the intake team",
    description: "Sets the team whose triage receives new customer requests.",
    tag: TAG,
    area: AREA,
  })
    .input(
      z.object({
        teamId: cloudId.describe("Team ID. Find teams with list_teams."),
      }),
    )
    .output(requestIntake),
  updateChannel: operation({
    method: "PATCH",
    path: "/request-channels/{channel}",
    operationId: "update_request_channel",
    summary: "Turn an intake channel on or off",
    description: "Starts or stops accepting customer requests on one channel.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ channel, enabled: z.boolean() }))
    .output(requestIntake),
  rotateChannelSecret: operation({
    method: "POST",
    path: "/request-channels/{channel}/rotate-secret",
    operationId: "rotate_request_channel_secret",
    summary: "Create a new intake address",
    description:
      "Replaces the channel's intake URL and secret. The old address stops working.",
    tag: TAG,
    area: AREA,
    mcp: "excluded",
    reason: "Returns a credential that is shown once in settings.",
    access: "session",
  })
    .input(z.object({ channel }))
    .output(
      z.object({
        channel,
        url: z.string(),
        secret: z.string(),
      }),
    ),
};
