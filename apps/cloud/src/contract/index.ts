import { generateOpenApiDocument } from "@pureportal/api";
import { integrationsContract } from "@pureportal/host/api";
import { connectionsContract } from "@pureportal/server";
import {
  eventTypesOf,
  webhookContract,
  webhooksDocument,
} from "@pureportal/webhooks";
import packageJson from "../../package.json";
import { cloudSessionCookie } from "../server/cloud/identity";
import { administrationContract } from "./administration";
import { aiContract } from "./ai";
import { attachmentsContract } from "./attachments";
import { agentSettingsContract } from "./agent-settings";
import { automationsContract } from "./automations";
import { billingContract } from "./billing";
import { recipesContract } from "./recipes";
import { chatsContract } from "./chats";
import { loopsContract } from "./loops";
import { productsContract } from "./products";
import { releasePipelinesContract } from "./release-pipelines";
import { releasesContract } from "./releases";
import { aiActivityContract } from "./ai-activity";
import { commentsContract } from "./comments";
import { customerRequestsContract } from "./customer-requests";
import { cyclesContract } from "./cycles";
import { emailSettingsContract } from "./email-settings";
import { cloudEvents } from "./events";
import { executionContract } from "./execution";
import { gitContract } from "./git";
import { inboxContract } from "./inbox";
import { initiativesContract } from "./initiatives";
import { issuesContract } from "./issues";
import { labelsContract } from "./labels";
import { notificationSettingsContract } from "./notification-settings";
import { pokerContract } from "./poker";
import { preferencesContract } from "./preferences";
import { projectStatusesContract } from "./project-statuses";
import { pulseContract } from "./pulse";
import { pullRequestsContract } from "./pull-requests";
import { projectsContract } from "./projects";
import { TITLE } from "./shared";
import { schedulesContract } from "./schedules";
import { slasContract } from "./slas";
import { teamsContract } from "./teams";
import { viewsContract } from "./views";

export const contract = {
  teams: teamsContract,
  issues: issuesContract,
  comments: commentsContract,
  attachments: attachmentsContract,
  labels: labelsContract,
  projects: projectsContract,
  projectStatuses: projectStatusesContract,
  cycles: cyclesContract,
  initiatives: initiativesContract,
  poker: pokerContract,
  views: viewsContract,
  inbox: inboxContract,
  preferences: preferencesContract,
  administration: administrationContract,
  slas: slasContract,
  pulse: pulseContract,
  ai: aiContract,
  notificationSettings: notificationSettingsContract,
  customerRequests: customerRequestsContract,
  emailSettings: emailSettingsContract,
  aiActivity: aiActivityContract,
  agentSettings: agentSettingsContract,
  schedules: schedulesContract,
  automations: automationsContract,
  loops: loopsContract,
  products: productsContract,
  releases: releasesContract,
  releasePipelines: releasePipelinesContract,
  git: gitContract,
  pullRequests: pullRequestsContract,
  chats: chatsContract,
  execution: executionContract,
  webhooks: webhookContract(eventTypesOf(cloudEvents)),
  integrations: integrationsContract,
  recipes: recipesContract,
  billing: billingContract,
  ...connectionsContract,
};

export function cloudDocument() {
  return generateOpenApiDocument(contract, {
    title: TITLE,
    version: packageJson.version,
    description:
      "Issues, projects, cycles, agent runs, pull requests and releases of a machdoch.cloud organization.",
    session: { cookie: cloudSessionCookie },
    webhooks: webhooksDocument(cloudEvents),
  });
}
