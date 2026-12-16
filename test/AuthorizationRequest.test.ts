import { describe, expect, it } from "vitest";

import { AuthorizationRequest } from "../nodes/Decionis/AuthorizationRequest";
import { AuthorizationRouting } from "../nodes/Decionis/AuthorizationRouting";
import { EvaluateInputError } from "../nodes/Decionis/EvaluateRequest";

describe("AuthorizationRequest", () => {
  it("sends only the fields given, never a workspace id", () => {
    const request = AuthorizationRequest.build("https://api.decionis.com/", {
      decisionType: "PAY_INVOICE",
      idempotencyKey: "inv-1",
      details: '{"org_id":"x","vendor":"acme"}',
      actorId: "n8n-workflow",
    });
    expect(request.url).toBe("https://api.decionis.com/v1/automation/authorizations");
    expect(request.body).toEqual({
      channel: "n8n",
      action_type: "PAY_INVOICE",
      idempotency_key: "inv-1",
      context: { vendor: "acme" },
    });
  });

  it("uses the fallback key when Idempotency Key is blank, and refuses no key at all", () => {
    expect(
      AuthorizationRequest.build("", {
        decisionType: "A",
        idempotencyKey: " ",
        fallbackIdempotencyKey: "exec-1-0",
      }).body.idempotency_key,
    ).toBe("exec-1-0");
    expect(() => AuthorizationRequest.build("", { decisionType: "A" })).toThrow(
      /Idempotency Key is required in Enforce/,
    );
  });

  it("refuses an amount, currency or action Decionis would not accept", () => {
    const base = { decisionType: "A", idempotencyKey: "k" };
    expect(() => AuthorizationRequest.build("", { ...base, amount: "-5" })).toThrow(
      "Amount must not be negative.",
    );
    expect(() => AuthorizationRequest.build("", { ...base, currency: "dollars" })).toThrow(
      /three-letter ISO 4217 code/,
    );
    expect(() => AuthorizationRequest.build("", { ...base, decisionType: "" })).toThrow(
      EvaluateInputError,
    );
  });
});

describe("AuthorizationRouting", () => {
  it("maps each next step to its output", () => {
    const output = (step: string) =>
      AuthorizationRouting.route({ required_next_action: step }, {}).output;
    expect(output("CONTINUE")).toBe(0);
    expect(output("AWAIT_APPROVAL")).toBe(1);
    expect(output("NOTIFY_AND_STOP")).toBe(1);
    expect(output("STOP")).toBe(2);
    expect(output("RUN_AND_RECORD")).toBe(2);
    expect(AuthorizationRouting.route(null, {}).output).toBe(2);
  });

  it("derives the verdict from the next step only when Decionis sent none", () => {
    const verdict = (body: Record<string, unknown>) =>
      AuthorizationRouting.route(body, {}).json.verdict;
    expect(verdict({ required_next_action: "CONTINUE" })).toBe("ALLOW");
    expect(verdict({ required_next_action: "NOTIFY_AND_STOP" })).toBe("ESCALATE");
    expect(verdict({ required_next_action: "STOP" })).toBe("BLOCK");
    expect(verdict({ required_next_action: "STOP", verdict: "ESCALATE" })).toBe("ESCALATE");
  });
});
