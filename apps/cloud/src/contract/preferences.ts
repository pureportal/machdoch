import { operation } from "@pureportal/api";
import * as z from "zod";
import {
  organizationSettingSchemas,
  teamSettingSchemas,
  userSettingSchemas,
} from "../lib/cloud-settings-contract";
import { sidebarPreferencesSchema } from "../lib/cloud-sidebar-contract";
import { teamId, UNTRUSTED } from "./shared";

const TAG = "Settings";
const AREA = "settings";

const instructions = "Standing instructions the agent follows.";

export const mySettings = z
  .object({
    reviewDiffLayout: userSettingSchemas["review.diffLayout"],
    reviewShowWhitespace: userSettingSchemas["review.showWhitespace"],
    agentInstructions:
      userSettingSchemas["agent.instructions"].describe(instructions),
    agentModel: userSettingSchemas["agent.model"].describe(
      "Default model for your agent chats, from list_ai_models.",
    ),
    agentHarness: userSettingSchemas["agent.harness"],
    agentPlacement: userSettingSchemas["agent.placement"],
  })
  .partial();

export const organizationSettings = z
  .object({
    agentInstructions:
      organizationSettingSchemas["agent.instructions"].describe(instructions),
    projectUpdateCadence: organizationSettingSchemas["projects.updateCadence"],
  })
  .partial();

export const teamSettings = z
  .object({
    agentInstructions:
      teamSettingSchemas["agent.instructions"].describe(instructions),
  })
  .partial();

const organizationSettingsOutput = organizationSettings.extend({
  agentInstructions:
    organizationSettings.shape.agentInstructions.describe(UNTRUSTED),
});

const teamSettingsOutput = teamSettings.extend({
  agentInstructions: teamSettings.shape.agentInstructions.describe(UNTRUSTED),
});

export const preferencesContract = {
  getMine: operation({
    method: "GET",
    path: "/personal-settings",
    operationId: "get_my_settings",
    summary: "Get your settings",
    description:
      "Returns your personal settings. Unset settings are left out and use their defaults.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(mySettings),
  updateMine: operation({
    method: "PATCH",
    path: "/personal-settings",
    operationId: "update_my_settings",
    summary: "Update your settings",
    description:
      "Changes your personal settings, such as review layout and agent defaults. Send only the settings to change.",
    tag: TAG,
    area: AREA,
  })
    .input(mySettings)
    .output(mySettings),
  getOrganization: operation({
    method: "GET",
    path: "/organization-settings",
    operationId: "get_organization_settings",
    summary: "Get organization settings",
    description: "Returns the organization's settings.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(organizationSettingsOutput),
  updateOrganization: operation({
    method: "PATCH",
    path: "/organization-settings",
    operationId: "update_organization_settings",
    summary: "Update organization settings",
    description:
      "Changes organization settings, such as agent instructions and the default project update cadence. Needs permission to manage settings.",
    tag: TAG,
    area: AREA,
  })
    .input(organizationSettings)
    .output(organizationSettingsOutput),
  getTeam: operation({
    method: "GET",
    path: "/teams/{teamId}/settings",
    operationId: "get_team_settings",
    summary: "Get team settings",
    description: "Returns a team's settings.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({ teamId }))
    .output(teamSettingsOutput),
  updateTeam: operation({
    method: "PATCH",
    path: "/teams/{teamId}/settings",
    operationId: "update_team_settings",
    summary: "Update team settings",
    description:
      "Changes a team's settings, such as its agent instructions. Needs permission to manage teams.",
    tag: TAG,
    area: AREA,
  })
    .input(teamSettings.extend({ teamId }))
    .output(teamSettingsOutput),
  getSidebar: operation({
    method: "GET",
    path: "/sidebar-preferences",
    operationId: "get_sidebar",
    summary: "Get your sidebar layout",
    description:
      "Returns how you arranged the sidebar: item placement and hidden sections and teams.",
    tag: TAG,
    area: AREA,
  })
    .input(z.object({}))
    .output(sidebarPreferencesSchema),
  updateSidebar: operation({
    method: "PUT",
    path: "/sidebar-preferences",
    operationId: "update_sidebar",
    summary: "Arrange your sidebar",
    description:
      "Replaces your sidebar layout. Items left out keep their default placement.",
    tag: TAG,
    area: AREA,
  })
    .input(sidebarPreferencesSchema)
    .output(sidebarPreferencesSchema),
};
