import { describe, expect, it } from "vitest";

import { EvaluateInputError } from "../nodes/Decionis/EvaluateRequest";
import { GrantRequest } from "../nodes/Decionis/GrantRequest";

const ESCALATION = "33333333-3333-4333-8333-333333333333";
const CLAIM_TOKEN = "c".repeat(43);

describe("GrantRequest.claim", () => {
  it("posts an empty body to the escalation's claims", () => {
    expect(GrantRequest.claim("https://api.decionis.com/", ESCALATION)).toEqual({
      url: `https://api.decionis.com/v1/automation/authorizations/${ESCALATION}/claims`,
      headers: { "Content-Type": "application/json" },
      body: {},
    });
  });

  it("requires an escalation ID and keeps it inside its path segment", () => {
    expect(() => GrantRequest.claim("", " ")).toThrow(EvaluateInputError);
    expect(GrantRequest.claim("", "a/../b").url).toBe(
      "https://api.decionis.com/v1/automation/authorizations/a%2F..%2Fb/claims",
    );
  });
});

describe("GrantRequest.record", () => {
  it("posts the tokens, the outcome and the reference to the escalation's receipts", () => {
    expect(
      GrantRequest.record("https://api.decionis.com", {
        escalationId: ESCALATION,
        executionToken: "eyJ.exec.token",
        claimToken: CLAIM_TOKEN,
        outcome: "failed",
        reference: "pay_9",
      }),
    ).toEqual({
      url: `https://api.decionis.com/v1/automation/authorizations/${ESCALATION}/receipts`,
      headers: { "Content-Type": "application/json" },
      body: {
        execution_token: "eyJ.exec.token",
        claim_token: CLAIM_TOKEN,
        outcome: "FAILED",
        reference: "pay_9",
      },
    });
  });

  it("defaults to COMMITTED and leaves out an empty reference", () => {
    const { body } = GrantRequest.record("", {
      escalationId: ESCALATION,
      executionToken: "t",
      claimToken: CLAIM_TOKEN,
    });
    expect(body).toEqual({ execution_token: "t", claim_token: CLAIM_TOKEN, outcome: "COMMITTED" });
  });

  it("refuses missing tokens, a token Decionis never issued and an unknown outcome", () => {
    const base = { escalationId: ESCALATION, executionToken: "t", claimToken: CLAIM_TOKEN };
    expect(() => GrantRequest.record("", { ...base, executionToken: "" })).toThrow(
      "Execution Token is required. Map it from Claim Grant.",
    );
    expect(() => GrantRequest.record("", { ...base, claimToken: "" })).toThrow(
      "Claim Token is required. Map it from Claim Grant.",
    );
    expect(() => GrantRequest.record("", { ...base, claimToken: "short" })).toThrow(
      /not one Decionis issued/,
    );
    expect(() => GrantRequest.record("", { ...base, outcome: "MAYBE" })).toThrow(
      'Outcome must be COMMITTED or FAILED, received "MAYBE".',
    );
  });
});

describe("GrantRequest.claimRefusal", () => {
  const refused = (reason: string) =>
    GrantRequest.claimRefusal({
      message: "Request failed with status code 409",
      response: {
        status: 409,
        data: { claimed: false, should_execute: false, required_next_action: "STOP", reason },
      },
    });

  it("says nothing may run and names the reason", () => {
    const refusal = refused("ALREADY_CLAIMED");
    expect(refusal.status).toBe(409);
    expect(refusal.reason).toBe("ALREADY_CLAIMED");
    expect(refusal.message).toBe("Nothing may run: ALREADY_CLAIMED");
    expect(refusal.description).toMatch(/already claimed/);
  });

  it("explains each refusal", () => {
    expect(refused("GRANT_EXPIRED").description).toMatch(/five minutes/);
    expect(refused("APPROVAL_PENDING").description).toMatch(/No one has approved it yet/);
    expect(refused("APPROVAL_REJECTED").description).toMatch(/was not approved/);
    expect(refused("SOMETHING_NEW").description).toMatch(/must not run/);
  });

  it("treats a 404 as an approval this key can't see", () => {
    const refusal = GrantRequest.claimRefusal({ response: { status: 404, data: {} } });
    expect(refusal.message).toMatch(/^Nothing may run: Decionis has no approval/);
    expect(refusal.description).toMatch(/same Decionis API credential/);
  });

  it("keeps the status advice for other failures, still saying nothing may run", () => {
    const refusal = GrantRequest.claimRefusal({ response: { status: 503 } });
    expect(refusal.message).toBe("Nothing may run: Decionis could not decide right now (503)");
  });
});
