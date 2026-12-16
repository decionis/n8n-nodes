import type { EvaluateMode } from "./EvaluateRequest";

/**
 * Turns an evaluate-decision response into the item the node emits and the
 * output it leaves on. Pure, with no n8n runtime imports.
 *
 * The wire verdicts are ALLOW, ESCALATE and BLOCK. The Protocol's outcome
 * vocabulary is bridged onto them, never relabelled: APPROVE → ALLOW,
 * ESCALATE and REVIEW → ESCALATE, REJECT → BLOCK. The response's own
 * `verdict` wins when it carries one.
 */
export type Verdict = "ALLOW" | "ESCALATE" | "BLOCK";

export type NextStep = "CONTINUE" | "AWAIT_APPROVAL" | "STOP";

/** Output indexes, in the order the node declares Allow, Escalate and Block. */
export const OUTPUT: Readonly<Record<Verdict, 0 | 1 | 2>> = { ALLOW: 0, ESCALATE: 1, BLOCK: 2 };

export const OUTPUT_NAMES = ["Allow", "Escalate", "Block"] as const;

const NEXT_STEP: Readonly<Record<Verdict, NextStep>> = {
  ALLOW: "CONTINUE",
  ESCALATE: "AWAIT_APPROVAL",
  BLOCK: "STOP",
};

const OUTCOME_BRIDGE: Readonly<Record<string, Verdict>> = {
  APPROVE: "ALLOW",
  ESCALATE: "ESCALATE",
  REVIEW: "ESCALATE",
  REJECT: "BLOCK",
};

export interface RoutedItem {
  output: 0 | 1 | 2;
  json: Record<string, unknown>;
}

export class VerdictRouting {
  /** A wire verdict passes through; a Protocol outcome is bridged; anything else is null. */
  static bridge(value: unknown): Verdict | null {
    if (typeof value !== "string") return null;
    const token = value.trim().toUpperCase();
    if (token === "ALLOW" || token === "ESCALATE" || token === "BLOCK") return token;
    return OUTCOME_BRIDGE[token] ?? null;
  }

  /**
   * The response's verdict. A response that names neither a verdict nor an
   * outcome Decionis knows is read as BLOCK: nothing allowed the step.
   */
  static verdictOf(response: Record<string, unknown>): Verdict {
    return (
      VerdictRouting.bridge(response.verdict) ?? VerdictRouting.bridge(response.outcome) ?? "BLOCK"
    );
  }

  /**
   * Whether the verdict holds the workflow. Observe never does. In Enforce,
   * the response's `enforcement_effect.verdict_effect` decides when present
   * (a workspace that only observes answers OBSERVED); otherwise the mode
   * the response reports, then the mode requested.
   */
  static isBinding(response: Record<string, unknown>, requested: EvaluateMode): boolean {
    if (requested === "SHADOW") return false;
    const effect = VerdictRouting.object(response.enforcement_effect).verdict_effect;
    if (effect === "OBSERVED") return false;
    if (effect === "BINDING") return true;
    const mode = typeof response.mode === "string" ? response.mode : requested;
    return mode === "ENFORCEMENT";
  }

  static route(response: unknown, requested: EvaluateMode, input: unknown): RoutedItem {
    const body = VerdictRouting.object(response);
    const evaluation = VerdictRouting.object(body.policy_evaluation);
    const verification = VerdictRouting.object(body.verification);
    const verdict = VerdictRouting.verdictOf(body);
    const binding = VerdictRouting.isBinding(body, requested);

    return {
      // An observed verdict never holds the workflow, so it leaves on Allow.
      output: binding ? OUTPUT[verdict] : OUTPUT.ALLOW,
      json: {
        verdict,
        binding,
        next_step: binding ? NEXT_STEP[verdict] : "CONTINUE",
        rule: VerdictRouting.textOrNull(evaluation.selected_rule_name),
        explanation: VerdictRouting.textOrNull(evaluation.selected_rule_rationale),
        reason_codes: Array.isArray(body.reason_codes) ? body.reason_codes : [],
        dossier_id: VerdictRouting.textOrNull(body.dossier_id),
        decision_id: VerdictRouting.textOrNull(body.evaluation_id),
        verification_url: VerdictRouting.textOrNull(
          verification.verification_url ?? verification.verification_page_url,
        ),
        policy_version: VerdictRouting.textOrNull(body.policy_version),
        outcome: VerdictRouting.textOrNull(body.outcome),
        mode: VerdictRouting.textOrNull(body.mode) ?? requested,
        input: VerdictRouting.object(input),
      },
    };
  }

  /**
   * An item whose decision request failed. Observe never holds the workflow,
   * so the item continues on Allow with the error beside it. Enforce never
   * lets an undecided item through, so it leaves on Block.
   */
  static failed(
    requested: EvaluateMode,
    input: unknown,
    error: { message: string; status: number | null },
  ): RoutedItem {
    const binding = requested === "ENFORCEMENT";
    return {
      output: binding ? OUTPUT.BLOCK : OUTPUT.ALLOW,
      json: {
        verdict: null,
        binding,
        next_step: binding ? "STOP" : "CONTINUE",
        error: error.message,
        http_status: error.status,
        mode: requested,
        input: VerdictRouting.object(input),
      },
    };
  }

  private static object(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private static textOrNull(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
  }
}
