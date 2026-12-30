import type { TaskReminder } from "../types.js";

interface InboxMessage {
  text: string;
  fromUser: boolean;
  onDelivered?: () => void;
}

/** Messages for an agent loop that reads them between two model calls. */
export class TurnInbox {
  private messages: InboxMessage[] = [];

  add(message: InboxMessage): void {
    this.messages.push(message);
  }

  get hasUserMessages(): boolean {
    return this.messages.some((message) => message.fromUser);
  }

  take(): string[] {
    const taken = this.messages;
    this.messages = [];
    for (const message of taken) message.onDelivered?.();
    return taken.map((message) => message.text);
  }
}

/** Delivers each reminder at its time. Returns a function that stops the rest. */
export const scheduleReminders = (
  reminders: readonly TaskReminder[],
  deliver: (reminder: TaskReminder) => void,
): (() => void) => {
  const timers = reminders.map((reminder) =>
    setTimeout(() => deliver(reminder), Math.max(0, reminder.at - Date.now())),
  );
  return () => {
    for (const timer of timers) clearTimeout(timer);
  };
};
