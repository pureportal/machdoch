"use client";

import { Archive, ArchiveRestore, Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  LoopLesson,
  LoopLessonAttempt,
  LoopLessonVersion,
} from "@/lib/cloud-loop-contract";
import { createCommandSender } from "./api-client";
import { useToast } from "./toast";

function attemptLabel(attempt: LoopLessonAttempt): string {
  return `${attempt.harness}${attempt.model ? `/${attempt.model}` : ""} · ${attempt.succeededRuns} of ${attempt.finishedRuns} succeeded`;
}

function VersionOutcomes({ version }: { version: LoopLessonVersion }) {
  const attempts = version.attempts.filter(
    (attempt) => attempt.finishedRuns > 0,
  );
  if (!attempts.length) return null;
  return (
    <div className="cloud-loop-revision-facts">
      {attempts.map((attempt) => (
        <span key={`${attempt.harness}/${attempt.model}`}>
          {attemptLabel(attempt)}
        </span>
      ))}
    </div>
  );
}

export function LoopLessons({
  loopId,
  lessons,
  editable,
}: {
  loopId: string;
  lessons: LoopLesson[];
  editable: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const sender = useRef(createCommandSender());
  const [editing, setEditing] = useState<LoopLesson | "new" | null>(null);
  const [pending, setPending] = useState(false);

  async function setRetired(lesson: LoopLesson, retired: boolean) {
    setPending(true);
    try {
      await sender.current(`loops/${loopId}/lessons/${lesson.id}/retire`, {
        version: lesson.version,
        retired,
      });
      router.refresh();
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : "Try again.", "error");
    } finally {
      setPending(false);
    }
  }

  const current = editing && editing !== "new" ? editing : null;

  return (
    <section className="cloud-loop-section" aria-labelledby="loop-lessons">
      <header>
        <h2 id="loop-lessons">Lessons</h2>
        {editable && (
          <Button
            size="icon"
            variant="ghost"
            aria-label="Add lesson"
            onClick={() => setEditing("new")}
          >
            <Plus />
          </Button>
        )}
      </header>
      {lessons.length ? (
        <ul className="cloud-loop-lessons">
          {lessons.map((lesson) => {
            const [latest, ...earlier] = lesson.versions;
            return (
              <li key={lesson.id} data-retired={lesson.retired || undefined}>
                <div className="cloud-loop-lesson-title">
                  <strong>{lesson.title}</strong>
                  {lesson.retired && (
                    <span className="cloud-task-state">Retired</span>
                  )}
                  {editable && (
                    <>
                      {!lesson.retired && (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Edit ${lesson.title}`}
                          disabled={pending}
                          onClick={() => setEditing(lesson)}
                        >
                          <Pencil />
                        </Button>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`${lesson.retired ? "Restore" : "Retire"} ${lesson.title}`}
                        disabled={pending}
                        onClick={() => void setRetired(lesson, !lesson.retired)}
                      >
                        {lesson.retired ? <ArchiveRestore /> : <Archive />}
                      </Button>
                    </>
                  )}
                </div>
                {latest && (
                  <>
                    <p>{latest.content}</p>
                    <VersionOutcomes version={latest} />
                  </>
                )}
                {lesson.retiredReason && <p>{lesson.retiredReason}</p>}
                {earlier.length > 0 && (
                  <details>
                    <summary>Earlier versions ({earlier.length})</summary>
                    <ol>
                      {earlier.map((version) => (
                        <li key={version.version}>
                          <p>{version.content}</p>
                          <VersionOutcomes version={version} />
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Empty</p>
      )}
      {editing && (
        <FormDialog
          open
          onOpenChange={(open) => !open && setEditing(null)}
          title={current ? "Edit lesson" : "Add lesson"}
          submitLabel="Save"
          onSubmit={async (form) => {
            await sender.current(`loops/${loopId}/lessons`, {
              version: current?.version ?? null,
              title: String(form.get("title") ?? ""),
              content: String(form.get("content") ?? ""),
              reason: String(form.get("reason") ?? ""),
            });
            router.refresh();
          }}
        >
          <Field label="Title" htmlFor="loop-lesson-title">
            <Input
              id="loop-lesson-title"
              name="title"
              required
              maxLength={200}
              defaultValue={current?.title ?? ""}
              readOnly={Boolean(current)}
            />
          </Field>
          <Field label="Lesson" htmlFor="loop-lesson-content">
            <Textarea
              id="loop-lesson-content"
              name="content"
              required
              maxLength={2000}
              defaultValue={current?.versions[0]?.content ?? ""}
            />
          </Field>
          <Field label="Reason" htmlFor="loop-lesson-reason">
            <Input id="loop-lesson-reason" name="reason" maxLength={1000} />
          </Field>
        </FormDialog>
      )}
    </section>
  );
}
