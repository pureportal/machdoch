import { generateOpenApiDocument } from "@pureportal/api";
import { connectionsContract } from "@pureportal/server";
import packageJson from "../../package.json";
import { cloudSessionCookie } from "../server/cloud/identity";
import { issuesContract } from "./issues";
import { labelsContract } from "./labels";
import { TITLE } from "./shared";
import { teamsContract } from "./teams";

export const contract = {
  teams: teamsContract,
  issues: issuesContract,
  labels: labelsContract,
  ...connectionsContract,
};

export function cloudDocument() {
  return generateOpenApiDocument(contract, {
    title: TITLE,
    version: packageJson.version,
    description:
      "Issues, projects, cycles, agent runs, pull requests and releases of a machdoch.cloud organization.",
    session: { cookie: cloudSessionCookie },
  });
}
