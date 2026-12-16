import { OUTPUT, VerdictRouting, type RoutedItem } from "./VerdictRouting";

/**
 * Routes an answer from POST /v1/automation/authorizations, which Enforce calls.
 * Pure, with no n8n runtime imports.
 *
 * The answer's `required_next_action` decides the output:
 *
 * - `CONTINUE` → Allow: the step may run now.
 * - `AWAIT_APPROVAL` → Escalate: a workspace approver was asked with a passkey.
 *   A workflow that starts with the Decionis Approval Trigger runs the step once
 *   it is approved.
 * - `NOTIFY_AND_STOP` → Escalate: it needs a person, but nobody can be asked.
 *   `reason` says what to fix.
 * - `STOP`, or anything Decionis did not say → Block.
 */
export type AutomationNextStep = "CONTINUE" | "AWAIT_APPROVAL" | "NOTIFY_AND_STOP" | "STOP";

const NEXT_STEP_OUTPUT: Readonly<Record<AutomationNextStep, 0 | 1 | 2>> = {
  CONTINUE: OUTPUT.ALLOW,
  AWAIT_APPROVAL: OUTPUT.ESCALATE,
  NOTIFY_AND_STOP: OUTPUT.ESCALATE,
  STOP: OUTPUT.BLOCK,
};

export class AuthorizationRouting {
  /** A next step Decionis named, or STOP: nothing allowed the step. */
  static nextStep(value: unknown): AutomationNextStep {
    const token = typeof value === "string" ? value.trim().toUpperCase() : "";
    return token in NEXT_STEP_OUTPUT ? (token as AutomationNextStep) : "STOP";
  }

  static route(response: unknown, input: unknown): RoutedItem {
    const body = AuthorizationRouting.object(response);
    const nextStep = AuthorizationRouting.nextStep(body.required_next_action);
    // Without a verdict, the step's own outcome stands in: only CONTINUE allows.
    const verdict =
      VerdictRouting.bridge(body.verdict) ??
      (nextStep === "CONTINUE" ? "ALLOW" : nextStep === "STOP" ? "BLOCK" : "ESCALATE");

    return {
      output: NEXT_STEP_OUTPUT[nextStep],
      json: {
        verdict,
        binding: body.binding !== false,
        next_step: nextStep,
        reason: AuthorizationRouting.textOrNull(body.reason),
        explanation: AuthorizationRouting.textOrNull(body.message),
        reason_codes: Array.isArray(body.reason_codes) ? body.reason_codes : [],
        authorization_id: AuthorizationRouting.textOrNull(body.authorization_id),
        escalation_id: AuthorizationRouting.textOrNull(body.escalation_id),
        escalation_expires_at: AuthorizationRouting.textOrNull(body.escalation_expires_at),
        grant_id: AuthorizationRouting.textOrNull(body.grant_id),
        decision_id: AuthorizationRouting.textOrNull(body.decision_id),
        dossier_id: AuthorizationRouting.textOrNull(body.dossier_id),
        policy_version: AuthorizationRouting.textOrNull(body.policy_version),
        mode: "ENFORCEMENT",
        input: AuthorizationRouting.object(input),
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
