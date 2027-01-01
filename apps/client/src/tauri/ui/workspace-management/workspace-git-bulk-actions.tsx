import {
  ArrowDownToLine,
  GitBranch,
  GitCommitHorizontal,
  LoaderCircle,
} from "lucide-react";
import { useCallback, useState, type JSX } from "react";
import { Button } from "@machdoch/media-studio/tauri/ui/components/ui/button.js";
import { Input } from "@machdoch/media-studio/tauri/ui/components/ui/input.js";
import { FloatingNotification } from "@machdoch/media-studio/tauri/ui/components/ui/notification.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@machdoch/media-studio/tauri/ui/components/ui/popover.js";
import {
  loadWorkspaceGitBranchStatus,
  runWorkspaceGitAction,
  switchWorkspaceGitBranches,
  type WorkspaceGitRepositoriesStatus,
} from "../runtime";
import type { WorkspaceGitControls } from "./use-workspace-git";
import {
  describeSkipped,
  planBulkBranchSwitch,
  planBulkCommit,
  planBulkPull,
  type BulkSkip,
} from "./workspace-git-bulk";

type BulkForm = "switch" | "commit";
type BulkTask = "pull" | BulkForm;

interface BulkReport {
  failed: boolean;
  text: string;
}

const BULK_FORMS = [
  {
    form: "switch",
    label: "Switch all",
    icon: GitBranch,
    field: "Branch",
    placeholder: "Branch name",
    submit: "Switch",
  },
  {
    form: "commit",
    label: "Commit all",
    icon: GitCommitHorizontal,
    field: "Commit message",
    placeholder: "Message",
    submit: "Commit",
  },
] as const;

const failureText = (relativePath: string, error: unknown): string =>
  `${relativePath || "."}: ${error instanceof Error ? error.message : String(error)}`;

export const WorkspaceGitBulkActions = ({
  controls,
  status,
}: {
  controls: WorkspaceGitControls;
  status: WorkspaceGitRepositoriesStatus;
}): JSX.Element => {
  const [form, setForm] = useState<BulkForm | null>(null);
  const [value, setValue] = useState("");
  const [running, setRunning] = useState<BulkTask | null>(null);
  const [report, setReport] = useState<BulkReport | null>(null);
  const dismissReport = useCallback((): void => setReport(null), []);

  const run = async (
    task: BulkTask,
    work: () => Promise<{ failures: string[]; skipped: BulkSkip[] }>,
  ): Promise<void> => {
    setRunning(task);
    setReport(null);
    try {
      const { failures, skipped } = await work();
      const lines = [...failures, describeSkipped(skipped)].filter(Boolean);
      setReport(
        lines.length > 0
          ? { failed: failures.length > 0, text: lines.join("\n") }
          : null,
      );
      if (failures.length === 0) {
        setForm(null);
        setValue("");
      }
    } catch (error) {
      setReport({
        failed: true,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setRunning(null);
      void controls.refresh();
    }
  };

  const pullAll = (): Promise<void> =>
    run("pull", async () => {
      const plan = planBulkPull(status.repositories);
      const failures: string[] = [];
      for (const repository of plan.targets) {
        await runWorkspaceGitAction(
          status.workspaceRoot,
          repository.repositoryRoot,
          "pull",
        ).catch((error: unknown) =>
          failures.push(failureText(repository.relativePath, error)),
        );
      }
      return { failures, skipped: plan.skipped };
    });

  const switchAll = (branchName: string): Promise<void> =>
    run("switch", async () => {
      const plan = planBulkBranchSwitch(
        await loadWorkspaceGitBranchStatus(status.workspaceRoot, branchName),
        branchName,
      );
      const results = plan.targets.length
        ? await switchWorkspaceGitBranches(
            status.workspaceRoot,
            plan.targets,
            true,
          )
        : [];
      return {
        failures: results.flatMap((result) =>
          result.error ? [failureText(result.relativePath, result.error)] : [],
        ),
        skipped: plan.skipped,
      };
    });

  const commitAll = (message: string): Promise<void> =>
    run("commit", async () => {
      const plan = planBulkCommit(status.repositories);
      if (
        plan.targets.length > 0 &&
        !window.confirm(
          `Stage and commit all changes in ${plan.targets.length === 1 ? "1 repository" : `${plan.targets.length} repositories`}?`,
        )
      ) {
        return { failures: [], skipped: [] };
      }
      const failures: string[] = [];
      for (const repository of plan.targets) {
        try {
          await runWorkspaceGitAction(
            status.workspaceRoot,
            repository.repositoryRoot,
            "stage-all",
          );
          await runWorkspaceGitAction(
            status.workspaceRoot,
            repository.repositoryRoot,
            "commit",
            {
              message,
            },
          );
        } catch (error) {
          failures.push(failureText(repository.relativePath, error));
        }
      }
      return { failures, skipped: plan.skipped };
    });

  const busy = controls.busy || running !== null;
  const changed = status.repositories.some(
    (repository) => repository.totalChanges > 0,
  );

  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={busy}
        onClick={() => void pullAll()}
      >
        {running === "pull" ? (
          <LoaderCircle className="animate-spin" />
        ) : (
          <ArrowDownToLine />
        )}
        Pull all
      </Button>
      {BULK_FORMS.map((entry) => {
        const Icon = entry.icon;
        return (
          <Popover
            key={entry.form}
            open={form === entry.form}
            onOpenChange={(open) => {
              if (running) return;
              setForm(open ? entry.form : null);
              setValue("");
            }}
          >
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy || (entry.form === "commit" && !changed)}
              >
                <Icon />
                {entry.label}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 p-2">
              <form
                className="flex items-center gap-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const text = value.trim();
                  if (!text) return;
                  void (entry.form === "switch"
                    ? switchAll(text)
                    : commitAll(text));
                }}
              >
                <Input
                  autoFocus
                  value={value}
                  aria-label={entry.field}
                  placeholder={entry.placeholder}
                  onChange={(event) => setValue(event.target.value)}
                  className="h-7 flex-1 border-slate-800 bg-slate-950 text-xs"
                />
                <Button
                  type="submit"
                  size="xs"
                  disabled={busy || !value.trim()}
                >
                  {running === entry.form ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <Icon />
                  )}
                  {entry.submit}
                </Button>
              </form>
            </PopoverContent>
          </Popover>
        );
      })}
      {report ? (
        <FloatingNotification
          tone={report.failed ? "error" : "info"}
          onDismiss={dismissReport}
        >
          <span className="block break-words whitespace-pre-wrap">
            {report.text}
          </span>
        </FloatingNotification>
      ) : null}
    </div>
  );
};
