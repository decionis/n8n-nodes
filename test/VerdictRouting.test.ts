import { describe, expect, it } from "vitest";

import { OUTPUT, VerdictRouting } from "../nodes/Decionis/VerdictRouting";

describe("VerdictRouting.bridge", () => {
  it("bridges protocol outcomes onto the wire verdicts", () => {
    expect(VerdictRouting.bridge("APPROVE")).toBe("ALLOW");
    expect(VerdictRouting.bridge("ESCALATE")).toBe("ESCALATE");
    expect(VerdictRouting.bridge("REVIEW")).toBe("ESCALATE");
    expect(VerdictRouting.bridge("REJECT")).toBe("BLOCK");
  });

  it("passes the wire verdicts through and knows nothing else", () => {
    expect(VerdictRouting.bridge("ALLOW")).toBe("ALLOW");
    expect(VerdictRouting.bridge("BLOCK")).toBe("BLOCK");
    expect(VerdictRouting.bridge("MAYBE")).toBeNull();
    expect(VerdictRouting.bridge(undefined)).toBeNull();
  });
});

describe("VerdictRouting.verdictOf", () => {
  it("prefers the response's verdict over its outcome", () => {
    expect(VerdictRouting.verdictOf({ verdict: "BLOCK", outcome: "APPROVE" })).toBe("BLOCK");
  });

  it("falls back to the outcome, and to BLOCK when neither is known", () => {
    expect(VerdictRouting.verdictOf({ outcome: "REVIEW" })).toBe("ESCALATE");
    expect(VerdictRouting.verdictOf({ verdict: "?", outcome: "?" })).toBe("BLOCK");
    expect(VerdictRouting.verdictOf({})).toBe("BLOCK");
  });
});

describe("VerdictRouting.isBinding", () => {
  it("never binds in Observe, whatever the response says", () => {
    expect(
      VerdictRouting.isBinding(
        { mode: "ENFORCEMENT", enforcement_effect: { verdict_effect: "BINDING" } },
        "SHADOW",
      ),
    ).toBe(false);
  });

  it("reads verdict_effect first in Enforce, then the response's mode", () => {
    expect(
      VerdictRouting.isBinding(
        { mode: "ENFORCEMENT", enforcement_effect: { verdict_effect: "OBSERVED" } },
        "ENFORCEMENT",
      ),
    ).toBe(false);
    expect(
      VerdictRouting.isBinding(
        { enforcement_effect: { verdict_effect: "BINDING" } },
        "ENFORCEMENT",
      ),
    ).toBe(true);
    expect(VerdictRouting.isBinding({ mode: "SHADOW" }, "ENFORCEMENT")).toBe(false);
    expect(VerdictRouting.isBinding({}, "ENFORCEMENT")).toBe(true);
  });
});

describe("VerdictRouting.route", () => {
  it("routes a binding verdict to its own output", () => {
    expect(VerdictRouting.route({ outcome: "APPROVE" }, "ENFORCEMENT", {}).output).toBe(
      OUTPUT.ALLOW,
    );
    expect(VerdictRouting.route({ outcome: "REVIEW" }, "ENFORCEMENT", {}).output).toBe(
      OUTPUT.ESCALATE,
    );
    expect(VerdictRouting.route({ outcome: "REJECT" }, "ENFORCEMENT", {}).output).toBe(
      OUTPUT.BLOCK,
    );
  });

  it("routes every observed verdict to Allow", () => {
    for (const outcome of ["APPROVE", "ESCALATE", "REVIEW", "REJECT"]) {
      const routed = VerdictRouting.route({ outcome }, "SHADOW", { a: 1 });
      expect(routed.output).toBe(OUTPUT.ALLOW);
      expect(routed.json).toMatchObject({ binding: false, next_step: "CONTINUE", input: { a: 1 } });
    }
  });

  it("falls back to the verification page when the API link is missing", () => {
    const routed = VerdictRouting.route(
      { outcome: "APPROVE", verification: { verification_page_url: "https://decionis.com/v/1" } },
      "ENFORCEMENT",
      {},
    );
    expect(routed.json.verification_url).toBe("https://decionis.com/v/1");
  });

  it("fills absent fields with null and an empty reason list", () => {
    const routed = VerdictRouting.route({ outcome: "APPROVE" }, "ENFORCEMENT", null);
    expect(routed.json).toMatchObject({
      rule: null,
      explanation: null,
      reason_codes: [],
      dossier_id: null,
      decision_id: null,
      verification_url: null,
      policy_version: null,
      input: {},
    });
  });
});

describe("VerdictRouting.failed", () => {
  it("continues on Allow in Observe and stops on Block in Enforce", () => {
    const error = { message: "down", status: 503 };
    expect(VerdictRouting.failed("SHADOW", {}, error)).toMatchObject({
      output: OUTPUT.ALLOW,
      json: { verdict: null, binding: false, next_step: "CONTINUE", error: "down" },
    });
    expect(VerdictRouting.failed("ENFORCEMENT", {}, error)).toMatchObject({
      output: OUTPUT.BLOCK,
      json: { verdict: null, binding: true, next_step: "STOP", http_status: 503 },
    });
  });
});
