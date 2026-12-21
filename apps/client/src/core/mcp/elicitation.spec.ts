import type { ElicitRequestFormParams } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import {
  confirmationRequest,
  elicitationQuestionItems,
  elicitationResult,
  isConfirmed,
} from "./elicitation.js";

const reservationForm: ElicitRequestFormParams = {
  mode: "form",
  message: "Cancel the reservation?",
  requestedSchema: {
    type: "object",
    properties: {
      confirm: { type: "boolean", title: "Confirm" },
      reason: {
        type: "string",
        title: "Reason",
        enum: ["guest", "venue"],
        enumNames: ["Guest asked", "Venue closed"],
      },
      note: { type: "string", description: "Shown to the guest" },
      guests: { type: "integer" },
    },
    required: ["confirm"],
  },
};

describe("elicitationQuestionItems", () => {
  it("asks one question per field with the server message first", () => {
    expect(elicitationQuestionItems(reservationForm)).toEqual([
      {
        id: "confirm",
        question: "Cancel the reservation?\n\nConfirm",
        options: [{ label: "Yes" }, { label: "No" }, { label: "Decline" }],
        allowOther: false,
      },
      {
        id: "reason",
        question: "Reason",
        options: [
          { label: "Guest asked" },
          { label: "Venue closed" },
          { label: "Decline" },
        ],
        allowOther: false,
      },
      {
        id: "note",
        question: "note: Shown to the guest",
        options: [{ label: "Decline" }],
        allowOther: true,
      },
      {
        id: "guests",
        question: "guests",
        options: [{ label: "Decline" }],
        allowOther: true,
      },
    ]);
  });

  it("asks to accept or decline a form without fields", () => {
    expect(
      elicitationQuestionItems({
        mode: "form",
        message: "Continue?",
        requestedSchema: { type: "object", properties: {} },
      }),
    ).toEqual([
      {
        id: "answer",
        question: "Continue?",
        options: [{ label: "Accept" }, { label: "Decline" }],
        allowOther: false,
      },
    ]);
  });
});

describe("elicitationResult", () => {
  it("accepts typed content from the answers", () => {
    expect(
      elicitationResult(reservationForm, {
        confirm: "Yes",
        reason: "Venue closed",
        note: " Sorry ",
        guests: "4",
      }),
    ).toEqual({
      action: "accept",
      content: { confirm: true, reason: "venue", note: "Sorry", guests: 4 },
    });
  });

  it("declines when any answer is Decline", () => {
    expect(
      elicitationResult(reservationForm, { confirm: "Yes", note: "Decline" }),
    ).toEqual({ action: "decline" });
  });
});

describe("confirmation", () => {
  it("confirms only an accepted yes", () => {
    const request = confirmationRequest("Lecka: cancel_reservation");

    expect(isConfirmed(elicitationResult(request, { confirm: "Yes" }))).toBe(
      true,
    );
    expect(isConfirmed(elicitationResult(request, { confirm: "No" }))).toBe(
      false,
    );
    expect(isConfirmed({ action: "cancel" })).toBe(false);
  });
});
