import { randomUUID } from "node:crypto";
import type { CloudActor } from "../../../lib/cloud-contract";
import type {
  LoopContextEntry,
  LoopHarness,
  LoopLesson,
  LoopLessonAttempt,
  LoopLessonRetire,
  LoopLessonSave,
} from "../../../lib/cloud-loop-contract";
import { checkRevision, CloudError } from "../access";
import type { CloudSql } from "../database";
import { revisionActionModels } from "./loop-revisions";

const maximumContextLessons = 20;

const outcomeColumns = `count(*) FILTER (WHERE NOT r.dry_run AND r.state<>'skipped')::integer AS runs,
  count(*) FILTER (WHERE NOT r.dry_run AND r.state='succeeded')::integer AS "succeededRuns",
  count(*) FILTER (WHERE NOT r.dry_run AND r.state IN ('succeeded','failed'))::integer AS "finishedRuns"`;

export function lessonTitleKey(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/gu, "");
}

export async function readLoopLessons(
  sql: CloudSql,
  organizationId: string,
  loopId: string,
): Promise<LoopLesson[]> {
  const parameters = [organizationId, loopId];
  const rows = (
    await sql.query<{
      id: string;
      title: string;
      version: number;
      retired: boolean;
      retiredReason: string;
      entryVersion: number;
      content: string;
      reason: string;
      createdAt: string;
    }>(
      `SELECT l.id,l.title,l.version,l.retired_at IS NOT NULL AS retired,l.retired_reason AS "retiredReason",
        lv.version AS "entryVersion",lv.content,lv.reason,
        to_char(lv.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
      FROM cloud_loop_lessons l JOIN cloud_loop_lesson_versions lv ON lv.organization_id=l.organization_id AND lv.lesson_id=l.id
      WHERE l.organization_id=$1 AND l.loop_id=$2
      ORDER BY l.retired_at IS NOT NULL,l.updated_at DESC,l.id,lv.version DESC`,
      parameters,
    )
  ).rows;
  const attempts = (
    await sql.query<
      LoopLessonAttempt & {
        lessonId: string;
        version: number;
      } & Record<string, unknown>
    >(
      `SELECT o."lessonId",o.version,COALESCE(v.snapshot->'executor'->>'harness','machdoch') AS harness,
        COALESCE(NULLIF(v.snapshot->'executor'->>'model',''),${revisionActionModels},'') AS model,
        sum(o.runs)::integer AS runs,sum(o."succeededRuns")::integer AS "succeededRuns",sum(o."finishedRuns")::integer AS "finishedRuns"
      FROM (
        SELECT u.lesson_id AS "lessonId",u.version,r.loop_revision,${outcomeColumns}
        FROM cloud_loop_lesson_uses u
        JOIN cloud_loop_lessons l ON l.organization_id=u.organization_id AND l.id=u.lesson_id
        JOIN cloud_automation_runs r ON r.organization_id=u.organization_id AND r.id=u.automation_run_id
        WHERE l.organization_id=$1 AND l.loop_id=$2
        GROUP BY 1,2,3
      ) o LEFT JOIN cloud_loop_revisions v ON v.organization_id=$1 AND v.loop_id=$2 AND v.revision=o.loop_revision
      GROUP BY 1,2,3,4 ORDER BY 1,2,3,4`,
      parameters,
    )
  ).rows;
  const lessons = new Map<string, LoopLesson>();
  for (const row of rows) {
    const lesson = lessons.get(row.id) ?? {
      id: row.id,
      title: row.title,
      version: row.version,
      retired: row.retired,
      retiredReason: row.retiredReason,
      versions: [],
    };
    lessons.set(row.id, lesson);
    lesson.versions.push({
      version: row.entryVersion,
      content: row.content,
      reason: row.reason,
      createdAt: row.createdAt,
      attempts: attempts
        .filter(
          (attempt) =>
            attempt.lessonId === row.id && attempt.version === row.entryVersion,
        )
        .map(({ harness, model, runs, succeededRuns, finishedRuns }) => ({
          harness: harness as LoopHarness,
          model,
          runs,
          succeededRuns,
          finishedRuns,
        })),
    });
  }
  return [...lessons.values()];
}

export async function saveLoopLesson(
  sql: CloudSql,
  actor: CloudActor,
  loopId: string,
  input: LoopLessonSave,
): Promise<{ id: string; version: number }> {
  const titleKey = lessonTitleKey(input.title);
  if (!titleKey)
    throw new CloudError(
      422,
      "lesson_title",
      "Name the lesson with letters or numbers.",
    );
  const existing = (
    await sql.query<{
      id: string;
      version: number;
      content: string;
      retired: boolean;
    }>(
      `SELECT l.id,l.version,lv.content,l.retired_at IS NOT NULL AS retired FROM cloud_loop_lessons l
      JOIN cloud_loop_lesson_versions lv ON lv.organization_id=l.organization_id AND lv.lesson_id=l.id AND lv.version=l.version
      WHERE l.organization_id=$1 AND l.loop_id=$2 AND l.title_key=$3 FOR UPDATE OF l`,
      [actor.organizationId, loopId, titleKey],
    )
  ).rows[0];
  if (!existing && input.version !== null)
    checkRevision(0, input.version);
  if (existing && input.version === null)
    throw new CloudError(
      409,
      "lesson_exists",
      "A lesson with this title exists. Edit it instead.",
    );
  if (existing) {
    checkRevision(existing.version, input.version!);
    if (existing.content === input.content && !existing.retired)
      throw new CloudError(
        422,
        "lesson_unchanged",
        "Change the lesson before saving it.",
      );
    if (existing.content === input.content) {
      await sql.query(
        `UPDATE cloud_loop_lessons SET title=$3,retired_at=NULL,retired_reason='',updated_at=clock_timestamp()
        WHERE organization_id=$1 AND id=$2`,
        [actor.organizationId, existing.id, input.title],
      );
      return { id: existing.id, version: existing.version };
    }
  }
  const id = existing?.id ?? randomUUID();
  const version = (existing?.version ?? 0) + 1;
  if (existing)
    await sql.query(
      `UPDATE cloud_loop_lessons SET title=$3,version=$4,retired_at=NULL,retired_reason='',updated_at=clock_timestamp()
      WHERE organization_id=$1 AND id=$2`,
      [actor.organizationId, id, input.title, version],
    );
  else
    await sql.query(
      "INSERT INTO cloud_loop_lessons (organization_id,id,loop_id,title_key,title) VALUES ($1,$2,$3,$4,$5)",
      [actor.organizationId, id, loopId, titleKey, input.title],
    );
  await sql.query(
    `INSERT INTO cloud_loop_lesson_versions (organization_id,lesson_id,version,content,reason,created_by)
    VALUES ($1,$2,$3,$4,$5,$6)`,
    [actor.organizationId, id, version, input.content, input.reason, actor.userId],
  );
  return { id, version };
}

export async function retireLoopLesson(
  sql: CloudSql,
  organizationId: string,
  loopId: string,
  lessonId: string,
  input: LoopLessonRetire,
): Promise<void> {
  const lesson = (
    await sql.query<{ version: number }>(
      "SELECT version FROM cloud_loop_lessons WHERE organization_id=$1 AND loop_id=$2 AND id=$3 FOR UPDATE",
      [organizationId, loopId, lessonId],
    )
  ).rows[0];
  if (!lesson)
    throw new CloudError(404, "not_found", "Lesson is unavailable.");
  checkRevision(lesson.version, input.version);
  await sql.query(
    `UPDATE cloud_loop_lessons SET retired_at=CASE WHEN $4 THEN COALESCE(retired_at,clock_timestamp()) END,
      retired_reason=CASE WHEN $4 THEN $5 ELSE '' END,updated_at=clock_timestamp()
    WHERE organization_id=$1 AND loop_id=$2 AND id=$3`,
    [organizationId, loopId, lessonId, input.retired, input.reason],
  );
}

export async function resolveLessonContext(
  sql: CloudSql,
  run: { organizationId: string; id: string; automationId: string },
): Promise<LoopContextEntry | null> {
  const lessons = (
    await sql.query<{
      id: string;
      version: number;
      title: string;
      content: string;
      succeededRuns: number;
      finishedRuns: number;
    }>(
      `SELECT l.id,l.version,l.title,lv.content,
        count(r.id) FILTER (WHERE NOT r.dry_run AND r.state='succeeded')::integer AS "succeededRuns",
        count(r.id) FILTER (WHERE NOT r.dry_run AND r.state IN ('succeeded','failed'))::integer AS "finishedRuns"
      FROM cloud_loop_lessons l
      JOIN cloud_loop_lesson_versions lv ON lv.organization_id=l.organization_id AND lv.lesson_id=l.id AND lv.version=l.version
      LEFT JOIN cloud_loop_lesson_uses u ON u.organization_id=l.organization_id AND u.lesson_id=l.id AND u.version=l.version AND u.automation_run_id<>$3
      LEFT JOIN cloud_automation_runs r ON r.organization_id=u.organization_id AND r.id=u.automation_run_id
      WHERE l.organization_id=$1 AND l.loop_id=$2 AND l.retired_at IS NULL
      GROUP BY l.id,l.version,l.title,lv.content,l.updated_at
      ORDER BY l.updated_at DESC,l.id LIMIT ${maximumContextLessons}`,
      [run.organizationId, run.automationId, run.id],
    )
  ).rows;
  if (!lessons.length) return null;
  for (const lesson of lessons)
    await sql.query(
      `INSERT INTO cloud_loop_lesson_uses (organization_id,lesson_id,version,automation_run_id) VALUES ($1,$2,$3,$4)
      ON CONFLICT DO NOTHING`,
      [run.organizationId, lesson.id, lesson.version, run.id],
    );
  return {
    kind: "lessons",
    title: "Lessons",
    items: lessons.map(
      (lesson) =>
        `${lesson.title}: ${lesson.content}${lesson.finishedRuns ? ` · ${lesson.succeededRuns} of ${lesson.finishedRuns} runs with it succeeded` : ""}`,
    ),
  };
}
