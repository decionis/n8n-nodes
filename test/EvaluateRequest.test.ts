import { describe, expect, it } from "vitest";

import { EvaluateInputError, EvaluateRequest } from "../nodes/Decionis/EvaluateRequest";

describe("EvaluateRequest.build", () => {
  it("builds the smallest request against the production endpoint", () => {
    const request = EvaluateRequest.build(undefined, { decisionType: "ISSUE_REFUND" });

    expect(request.url).toBe("https://api.decionis.com/v1/protocol/evaluate-decision");
    expect(request.headers).toEqual({ "Content-Type": "application/json" });
    expect(request.body).toEqual({
      decision_type: "ISSUE_REFUND",
      mode: "ENFORCEMENT",
      channel: "n8n",
      context: {
        actor: { id: "n8n-workflow", type: "AUTOMATION" },
        source_system: "n8n",
        integration_surface: "decionis_n8n_node",
      },
    });
  });

  it("maps every field", () => {
    const request = EvaluateRequest.build("https://staging.decionis.dev/", {
      decisionType: "ISSUE_REFUND",
      mode: "SHADOW",
      amount: "249.50",
      currency: "usd",
      details: { order_id: "ord_1", region: "EU" },
      additionalContext: '{"risk_score":0.42,"region":"US"}',
      actorId: "agent-7",
      actorType: "AGENT",
      resource: "orders/ord_1",
      workflowKey: "refunds",
      policy: "refund-policy",
      idempotencyKey: "evt_789",
    });

    expect(request.url).toBe("https://staging.decionis.dev/v1/protocol/evaluate-decision");
    expect(request.headers).toEqual({
      "Content-Type": "application/json",
      "Idempotency-Key": "evt_789",
    });
    expect(request.body).toEqual({
      decision_type: "ISSUE_REFUND",
      mode: "SHADOW",
      channel: "n8n",
      amount: 249.5,
      workflow_key: "refunds",
      policy_id: "refund-policy",
      context: {
        order_id: "ord_1",
        region: "US",
        risk_score: 0.42,
        amount: 249.5,
        currency: "USD",
        resource: "orders/ord_1",
        actor: { id: "agent-7", type: "AGENT" },
        source_system: "n8n",
        integration_surface: "decionis_n8n_node",
      },
    });
  });

  it("never carries org_id, at the top level or in the context", () => {
    const request = EvaluateRequest.build(undefined, {
      decisionType: "ISSUE_REFUND",
      details: { org_id: "your-org-id" },
      additionalContext: { org_id: "00000000-0000-0000-0000-000000000000" },
    });
    expect(request.body).not.toHaveProperty("org_id");
    expect(request.body.context).not.toHaveProperty("org_id");
  });

  it("reads Enforce as the default mode and only an explicit SHADOW as Observe", () => {
    expect(EvaluateRequest.mode(undefined)).toBe("ENFORCEMENT");
    expect(EvaluateRequest.mode("")).toBe("ENFORCEMENT");
    expect(EvaluateRequest.mode("PARALLEL")).toBe("ENFORCEMENT");
    expect(EvaluateRequest.mode("shadow")).toBe("SHADOW");
  });

  it("refuses a missing or overlong action, bad JSON and a non-numeric amount", () => {
    expect(() => EvaluateRequest.build(undefined, {})).toThrow(EvaluateInputError);
    expect(() => EvaluateRequest.build(undefined, { decisionType: "x".repeat(121) })).toThrow(
      "Action must be 120 characters or fewer.",
    );
    expect(() =>
      EvaluateRequest.build(undefined, { decisionType: "A", details: "{not json" }),
    ).toThrow("Details must be valid JSON.");
    expect(() =>
      EvaluateRequest.build(undefined, { decisionType: "A", additionalContext: "[1]" }),
    ).toThrow("Additional Context must be a JSON object.");
    expect(() => EvaluateRequest.build(undefined, { decisionType: "A", amount: "1,000" })).toThrow(
      'Amount must be a number, received "1,000".',
    );
  });

  it("omits an empty amount and an empty idempotency key", () => {
    const request = EvaluateRequest.build(undefined, {
      decisionType: "A",
      amount: "  ",
      idempotencyKey: " ",
    });
    expect(request.body).not.toHaveProperty("amount");
    expect(request.headers).not.toHaveProperty("Idempotency-Key");
  });
});

describe("EvaluateRequest.pairs", () => {
  it("turns the Details pairs into one object, skipping unnamed rows", () => {
    expect(
      EvaluateRequest.pairs({
        detail: [
          { name: "vendor", value: "Acme" },
          { name: " ", value: "skipped" },
          { name: "vendor", value: "Globex" },
          { name: "risk", value: 0.4 },
        ],
      }),
    ).toEqual({ vendor: "Globex", risk: 0.4 });
  });

  it("answers an empty object for anything else", () => {
    expect(EvaluateRequest.pairs(undefined)).toEqual({});
    expect(EvaluateRequest.pairs({})).toEqual({});
    expect(EvaluateRequest.pairs("{}")).toEqual({});
  });
});
