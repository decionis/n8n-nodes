import { ApiErrorMapping } from "./ApiErrorMapping";
import { EvaluateInputError, EvaluateRequest } from "./EvaluateRequest";

/**
 * Requests for the approval loop's last two steps, and what their refusals mean.
 * Pure, with no n8n runtime imports.
 *
 * - Claim Grant: POST /v1/automation/authorizations/{escalation_id}/claims
 * - Record Result: POST /v1/automation/authorizations/{escalation_id}/receipts
 */
export type ResultOutcome = "COMMITTED" | "FAILED";

export interface GrantRequestShape {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface GrantRefusal {
  status: number | null;
  reason: string | null;
  message: string;
  description: string;
}

const CLAIM_TOKEN = /^[A-Za-z0-9_-]{43,128}$/;

export class GrantRequest {
  static claim(baseUrl: unknown, escalationId: unknown): GrantRequestShape {
    return {
      url: `${GrantRequest.authorizationUrl(baseUrl, escalationId)}/claims`,
      headers: { "Content-Type": "application/json" },
      body: {},
    };
  }

  static record(
    baseUrl: unknown,
    fields: {
      escalationId?: unknown;
      executionToken?: unknown;
      claimToken?: unknown;
      outcome?: unknown;
      reference?: unknown;
    },
  ): GrantRequestShape {
    const executionToken = GrantRequest.text(fields.executionToken);
    if (!executionToken) {
      throw new EvaluateInputError("Execution Token is required. Map it from Claim Grant.");
    }
    const claimToken = GrantRequest.text(fields.claimToken);
    if (!claimToken) {
      throw new EvaluateInputError("Claim Token is required. Map it from Claim Grant.");
    }
    if (!CLAIM_TOKEN.test(claimToken)) {
      throw new EvaluateInputError(
        "Claim Token is not one Decionis issued. Map claim_token from Claim Grant.",
      );
    }
    const outcome = GrantRequest.text(fields.outcome).toUpperCase() || "COMMITTED";
    if (outcome !== "COMMITTED" && outcome !== "FAILED") {
      throw new EvaluateInputError(`Outcome must be COMMITTED or FAILED, received "${outcome}".`);
    }
    const reference = GrantRequest.text(fields.reference);
    if (reference.length > 500) {
      throw new EvaluateInputError("Reference must be 500 characters or fewer.");
    }
    return {
      url: `${GrantRequest.authorizationUrl(baseUrl, fields.escalationId)}/receipts`,
      headers: { "Content-Type": "application/json" },
      body: {
        execution_token: executionToken,
        claim_token: claimToken,
        outcome: outcome as ResultOutcome,
        ...(reference ? { reference } : {}),
      },
    };
  }

  /** Why Decionis refused a claim, and that nothing may run because of it. */
  static claimRefusal(error: unknown): GrantRefusal {
    const status = ApiErrorMapping.status(error);
    const reason = ApiErrorMapping.bodyField(error, "reason");
    if (status === 409 || reason) {
      return {
        status,
        reason,
        message: `Nothing may run: ${reason ?? "Decionis refused the claim"}`,
        description: GrantRequest.reasonAdvice(reason),
      };
    }
    if (status === 404) {
      return {
        status,
        reason: null,
        message: "Nothing may run: Decionis has no approval with this Escalation ID (404)",
        description:
          "Use the Escalation ID from the Decionis Approval Trigger, with the same Decionis API credential that asked for the approval. Approvals are visible only to the key that started them.",
      };
    }
    const failure = ApiErrorMapping.describe(error);
    return {
      status,
      reason: null,
      message: `Nothing may run: ${failure.message}`,
      description: failure.description,
    };
  }

  /** Why Decionis did not record a result. */
  static recordRefusal(error: unknown): GrantRefusal {
    const status = ApiErrorMapping.status(error);
    if (status === 404) {
      return {
        status,
        reason: null,
        message: "Decionis has no approval with this Escalation ID (404)",
        description:
          "Map the Escalation ID, Execution Token and Claim Token from the Claim Grant step, and use the same Decionis API credential.",
      };
    }
    const failure = ApiErrorMapping.describe(error);
    const codes = ApiErrorMapping.bodyField(error, "error");
    return {
      status,
      reason: codes,
      message: `Decionis did not record the result: ${failure.message}`,
      description: failure.description,
    };
  }

  static reasonAdvice(reason: string | null): string {
    switch (reason) {
      case "ALREADY_CLAIMED":
        return "This approval was already claimed, so the approved step has run or is running. Don't run it again.";
      case "GRANT_EXPIRED":
      case "APPROVAL_GRANT_EXPIRED":
        return "The five minutes to run the approved step have passed. Ask Decionis again to run it.";
      case "APPROVAL_PENDING":
        return "No one has approved it yet. Start this workflow from the Decionis Approval Trigger with Outcome set to Approved.";
      case "APPROVAL_REJECTED":
      case "APPROVAL_BLOCKED":
      case "APPROVAL_EXPIRED":
      case "APPROVAL_CANCELLED":
      case "APPROVAL_FAILED":
        return "It was not approved, so the step must not run.";
      default:
        return "The protected step must not run. Open the decision in your Decionis workspace to see why.";
    }
  }

  private static authorizationUrl(baseUrl: unknown, escalationId: unknown): string {
    const id = GrantRequest.text(escalationId);
    if (!id) {
      throw new EvaluateInputError(
        "Escalation ID is required. Map escalation_id from the Decionis Approval Trigger.",
      );
    }
    return `${EvaluateRequest.baseUrl(baseUrl)}/v1/automation/authorizations/${encodeURIComponent(id)}`;
  }

  private static text(value: unknown): string {
    if (value === undefined || value === null) return "";
    return String(value).trim();
  }
}
