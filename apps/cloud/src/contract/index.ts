import { generateOpenApiDocument } from "@pureportal/api";
import { connectionsContract } from "@pureportal/server";
import packageJson from "../../package.json";
import { cloudSessionCookie } from "../server/cloud/identity";
import { labelsContract } from "./labels";
import { TITLE } from "./shared";

export const contract = {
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
