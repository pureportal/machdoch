import type { CloudActor } from "../../../lib/cloud-contract";
import { CloudError, command, requireMembership } from "../access";
import type { CloudDatabase, CloudSql } from "../database";
import { sameRepository } from "../git/repository-access";

export interface AgentRepositoryScope {
  allows(url: string): boolean;
  allowsId(repositoryId: string): boolean;
}

const unrestricted: AgentRepositoryScope = {
  allows: () => true,
  allowsId: () => true,
};

export async function agentRepositoryScope(
  sql: CloudSql,
  actor: CloudActor,
): Promise<AgentRepositoryScope> {
  const allowed = (
    await sql.query<{ id: string; webUrl: string | null }>(
      `SELECT r.id,r.web_url AS "webUrl" FROM cloud_agent_allowed_repositories a
      JOIN cloud_git_repositories r ON r.organization_id=a.organization_id AND r.id=a.repository_id
      WHERE a.organization_id=$1 AND a.user_id=$2`,
      [actor.organizationId, actor.userId],
    )
  ).rows;
  if (!allowed.length) return unrestricted;
  const ids = new Set(allowed.map((entry) => entry.id));
  return {
    allows: (url) =>
      allowed.some(
        (entry) => entry.webUrl !== null && sameRepository(entry.webUrl, url),
      ),
    allowsId: (repositoryId) => ids.has(repositoryId),
  };
}

export class CloudAgentPersonalization {
  constructor(private readonly database: CloudDatabase) {}

  repositoryIds(actor: CloudActor): Promise<string[]> {
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      const repositories = await sql.query<{ repositoryId: string }>(
        `SELECT repository_id AS "repositoryId" FROM cloud_agent_allowed_repositories WHERE organization_id=$1 AND user_id=$2 ORDER BY repository_id`,
        [actor.organizationId, actor.userId],
      );
      return repositories.rows.map((row) => row.repositoryId);
    });
  }

  setRepositories(
    actor: CloudActor,
    commandId: string,
    repositoryIds: string[],
  ): Promise<{ repositoryIds: string[] }> {
    const unique = [...new Set(repositoryIds)].sort();
    return this.database.transaction(async (sql) => {
      await requireMembership(sql, actor);
      return command(
        sql,
        actor,
        commandId,
        { kind: "agent.repositories", repositoryIds: unique },
        async () => {
          const known = (
            await sql.query<{ count: number }>(
              "SELECT count(*)::integer AS count FROM cloud_git_repositories WHERE organization_id=$1 AND id=ANY($2::uuid[])",
              [actor.organizationId, unique],
            )
          ).rows[0]!.count;
          if (known !== unique.length)
            throw new CloudError(
              422,
              "repository_unavailable",
              "Choose connected repositories.",
            );
          await sql.query(
            "DELETE FROM cloud_agent_allowed_repositories WHERE organization_id=$1 AND user_id=$2",
            [actor.organizationId, actor.userId],
          );
          await sql.query(
            `INSERT INTO cloud_agent_allowed_repositories (organization_id,user_id,repository_id)
            SELECT $1,$2,unnest($3::uuid[])`,
            [actor.organizationId, actor.userId, unique],
          );
          return { repositoryIds: unique };
        },
      );
    });
  }

  repositoryScope(actor: CloudActor): Promise<AgentRepositoryScope> {
    return this.database.transaction((sql) => agentRepositoryScope(sql, actor));
  }
}
