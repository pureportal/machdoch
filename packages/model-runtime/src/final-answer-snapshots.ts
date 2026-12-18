import { randomUUID } from "node:crypto";
import type { FinalAnswerStreamSnapshot } from "./types.ts";

const MAX_ANSWER_BYTES = 1_048_576;

export class FinalAnswerSnapshots {
  private readonly responseId = randomUUID();
  private readonly answerId = randomUUID();
  private text = "";
  private sequence = 0;
  private status: FinalAnswerStreamSnapshot["status"] | null = null;

  append(delta: string): FinalAnswerStreamSnapshot | null {
    if (this.status !== null && this.status !== "streaming") return null;
    const text = this.text + delta;
    if (Buffer.byteLength(text, "utf8") > MAX_ANSWER_BYTES)
      return this.snapshot(
        "limited",
        "The final answer stream exceeded its local size limit. Read a shorter completed selection.",
      );
    this.text = text;
    return this.snapshot("streaming");
  }

  complete(): FinalAnswerStreamSnapshot | null {
    return this.status === "streaming" ? this.snapshot("completed") : null;
  }

  retract(): FinalAnswerStreamSnapshot | null {
    return this.status === "streaming"
      ? this.snapshot(
          "retracted",
          "The answer stream did not complete. Read the completed answer deliberately.",
        )
      : null;
  }

  private snapshot(
    status: FinalAnswerStreamSnapshot["status"],
    reason?: string,
  ): FinalAnswerStreamSnapshot {
    this.status = status;
    this.sequence += 1;
    return {
      source: "openai-responses",
      channel: "final_answer",
      responseId: this.responseId,
      answerId: this.answerId,
      sequence: this.sequence,
      text: this.text,
      status,
      ...(reason ? { reason } : {}),
    };
  }
}
