"use client";

import { pollWhileVisible } from "@machdoch/product-ui/view-visibility";
import { holderCan } from "@/lib/cloud-permissions";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Layers, RotateCcw, Eye } from "lucide-react";
import type { CloudIssue, CloudWorkspace } from "@/lib/cloud-contract";
import { api, call, ifMatch, type PokerRound } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { PokerVotes } from "./poker-votes";
import { CloudRequestError, formText } from "./api-client";
import { ErrorToast, useToast } from "./toast";

export async function latestPokerRound(
  issueId: string,
  signal?: AbortSignal,
): Promise<PokerRound | null> {
  const rounds = await call(
    api.GET("/issues/{issueId}/poker-rounds", {
      params: { path: { issueId }, query: { limit: 1 } },
      signal,
    }),
  );
  return rounds.items[0] ?? null;
}

export function PokerPanel({
  initial,
  issue,
  workspace,
  dirty,
  onDecision,
}: {
  initial: PokerRound | null;
  issue: CloudIssue;
  workspace: CloudWorkspace;
  dirty: boolean;
  onDecision: () => Promise<void>;
}) {
  const [round, setRound] = useState(initial);
  const [pending, setPending] = useState(false);
  const toast = useToast();
  const [connectionError, setConnectionError] = useState("");
  const [takingOver, setTakingOver] = useState(false);
  const requestSequence = useRef(0);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const sequence = ++requestSequence.current;
      const next = await latestPokerRound(issue.id, signal);
      if (sequence === requestSequence.current) {
        setRound(next);
        setConnectionError("");
      }
    },
    [issue.id],
  );
  useEffect(() => {
    const abort = new AbortController();
    async function poll() {
      try {
        await refresh(abort.signal);
      } catch (reason) {
        if (abort.signal.aborted) return;
        if (
          reason instanceof CloudRequestError &&
          [401, 403, 404].includes(reason.status)
        )
          setRound(null);
        setConnectionError((reason as Error).message);
      }
    }
    const stop = pollWhileVisible(poll, 3000);
    return () => {
      abort.abort();
      stop();
      requestSequence.current++;
    };
  }, [refresh]);

  async function perform(action: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    try {
      await action();
      await refresh();
    } catch (reason) {
      toast((reason as Error).message, "error");
    } finally {
      setPending(false);
    }
  }
  const writable = holderCan(workspace.actor, "issues.edit");
  const facilitator = round?.facilitatorId === workspace.actor.id;
  const active = round?.status === "voting" || round?.status === "revealed";
  const problem =
    round &&
    (connectionError ||
      (active && round.stale
        ? "The issue changed. Restart the round before recording an estimate."
        : ""));
  const unavailable = pending || dirty || Boolean(connectionError);
  const ownVote = round?.votes.find(
    (vote) => vote.userId === workspace.actor.id,
  )?.card;
  function act(
    action: "reveal" | "restart" | "close" | "takeover",
    target: PokerRound,
  ) {
    return call(
      api.POST(`/poker-rounds/{roundId}/${action}`, {
        params: { path: { roundId: target.id } },
        headers: ifMatch(target.revision),
      }),
    );
  }
  return (
    <section className="cloud-poker" aria-label="Planning poker">
      <header className="cloud-poker-heading">
        <h2>
          <Layers size={17} aria-hidden="true" />
          {active ? `Round ${round.generation}` : "Planning poker"}
        </h2>
        <span
          className="cloud-poker-phase"
          role="status"
          title={problem || undefined}
          data-error={problem ? "" : undefined}
        >
          {problem ||
            (active &&
              (round.status === "voting" ? "Voting open" : "Votes revealed"))}
        </span>
        {!active && writable && !issue.archived && (
          <Button
            variant="outline"
            disabled={unavailable}
            title={dirty ? "Save changes before starting poker" : undefined}
            onClick={() =>
              void perform(() =>
                call(
                  api.POST("/issues/{issueId}/poker-rounds", {
                    params: { path: { issueId: issue.id } },
                    headers: ifMatch(issue.revision),
                  }),
                ),
              )
            }
          >
            Start poker
          </Button>
        )}
      </header>
      <ErrorToast message={round ? null : connectionError} />
      {round && (
        <>
          <div className="cloud-poker-table">
            <div className="cloud-poker-play">
              {round.status === "voting" && (
                <>
                  <h3>Your estimate</h3>
                  <div
                    className="cloud-poker-cards"
                    role="group"
                    aria-label="Estimate cards"
                  >
                    {round.scale.map((card) => (
                      <Button
                        variant="outline"
                        key={card.label}
                        type="button"
                        aria-label={`Vote ${card.label}`}
                        aria-pressed={ownVote === card.label}
                        data-text-card={card.label.length > 3}
                        data-wide-card={card.label.length > 10}
                        disabled={unavailable || !writable || round.stale}
                        onClick={() =>
                          void perform(() =>
                            call(
                              api.POST("/poker-rounds/{roundId}/votes", {
                                params: { path: { roundId: round.id } },
                                headers: ifMatch(round.revision),
                                body: { card: card.label },
                              }),
                            ),
                          )
                        }
                      >
                        <span>{card.label}</span>
                        {ownVote === card.label && (
                          <Check size={14} aria-hidden="true" />
                        )}
                      </Button>
                    ))}
                  </div>
                </>
              )}
              {round.status === "decided" && (
                <p role="status" className="cloud-poker-decision">
                  Estimate: <strong>{round.decision}</strong>
                  {round.rationale && (
                    <span className="ml-3 text-muted-foreground">
                      {round.rationale}
                    </span>
                  )}
                </p>
              )}
              {round.status === "closed" && (
                <p className="text-muted-foreground">Round closed</p>
              )}
              {!facilitator &&
                active &&
                holderCan(workspace.actor, "teams.manage") && (
                  <Button
                    variant="outline"
                    disabled={unavailable}
                    onClick={() => setTakingOver(true)}
                  >
                    Take over round
                  </Button>
                )}
              {facilitator && active && (
                <>
                  <div className="cloud-editor-actions">
                    {round.status === "voting" && (
                      <Button
                        variant="default"
                        disabled={unavailable || !round.votes.length}
                        onClick={() => void perform(() => act("reveal", round))}
                      >
                        <Eye aria-hidden="true" />
                        Reveal votes
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      disabled={unavailable}
                      onClick={() => void perform(() => act("restart", round))}
                    >
                      <RotateCcw aria-hidden="true" />
                      Restart round
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={pending}
                      onClick={() => void perform(() => act("close", round))}
                    >
                      Close round
                    </Button>
                  </div>
                  {round.status === "revealed" && (
                    <form
                      className="cloud-poker-decision-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        void perform(async () => {
                          await call(
                            api.POST("/poker-rounds/{roundId}/decision", {
                              params: { path: { roundId: round.id } },
                              headers: ifMatch(round.revision),
                              body: {
                                card: formText(form, "card"),
                                rationale: formText(form, "rationale"),
                              },
                            }),
                          );
                          await onDecision();
                        });
                      }}
                    >
                      <Field label="Agreed estimate" htmlFor="agreed-estimate">
                        <Select
                          id="agreed-estimate"
                          name="card"
                          required
                          disabled={unavailable || round.stale}
                          defaultValue=""
                        >
                          <option value="" disabled>
                            Select estimate
                          </option>
                          {round.scale
                            .filter((card) => card.points !== null)
                            .map((card) => (
                              <option key={card.label}>{card.label}</option>
                            ))}
                        </Select>
                      </Field>
                      <Field label="Rationale" htmlFor="rationale">
                        <Input
                          id="rationale"
                          name="rationale"
                          maxLength={4000}
                          disabled={unavailable || round.stale}
                        />
                      </Field>
                      <Button
                        type="submit"
                        disabled={unavailable || round.stale}
                      >
                        Record estimate
                      </Button>
                    </form>
                  )}
                </>
              )}
            </div>
            <aside className="cloud-poker-results">
              <PokerVotes round={round} />
            </aside>
          </div>
        </>
      )}
      {!round && (
        <div className="cloud-poker-empty">
          <Layers size={28} aria-hidden="true" />
          <p>No round started.</p>
        </div>
      )}
      {dirty && writable && (
        <p role="status" className="mt-4 text-muted-foreground">
          Save issue changes to continue planning poker.
        </p>
      )}
      <FormDialog
        open={takingOver}
        onOpenChange={setTakingOver}
        title="Take over round"
        submitLabel="Take over round"
        onSubmit={async () => {
          if (!round) return;
          await act("takeover", round);
          await refresh();
        }}
      >
        <p>You will replace the current facilitator and control this round.</p>
      </FormDialog>
    </section>
  );
}
