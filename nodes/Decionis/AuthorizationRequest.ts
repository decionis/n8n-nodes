import { EvaluateInputError, EvaluateRequest, type EvaluateFieldValues } from "./EvaluateRequest";

/**
 * The request Enforce sends to POST /v1/automation/authorizations.
 *
 * Decionis builds the execution intent from these plain fields, so a step it
 * holds for approval can later be claimed exactly as the approver saw it. The
 * body never carries `org_id`: the API key names the workspace.
 *
 * Pure mapping with no n8n runtime imports.
 */
export interface AuthorizationFieldValues extends EvaluateFieldValues {
  environment?: unknown;
  /** Used when Idempotency Key is blank, so a retry of the same run still replays. */
  fallbackIdempotencyKey?: string;
}

export interface AuthorizationRequestShape {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export const ENFORCE_ROUTE = "/v1/automation/authorizations";

/** The actor the Actor ID option defaults to; it names no one, so it is not sent. */
const DEFAULT_ACTOR_ID = "n8n-workflow";

export class AuthorizationRequest {
  static build(baseUrl: unknown, fields: AuthorizationFieldValues): AuthorizationRequestShape {
    const actionType = AuthorizationRequest.text(fields.decisionType);
    if (!actionType) throw new EvaluateInputError("Action is required.");
    if (actionType.length > 120) {
      throw new EvaluateInputError("Action must be 120 characters or fewer.");
    }

    const idempotencyKey =
      AuthorizationRequest.text(fields.idempotencyKey) ||
      AuthorizationRequest.text(fields.fallbackIdempotencyKey);
    if (!idempotencyKey) {
      throw new EvaluateInputError(
        "Idempotency Key is required in Enforce, so a retry returns the same decision.",
      );
    }
    if (idempotencyKey.length > 200) {
      throw new EvaluateInputError("Idempotency Key must be 200 characters or fewer.");
    }

    const amount = EvaluateRequest.amount(fields.amount);
    if (amount !== undefined && amount < 0) {
      throw new EvaluateInputError("Amount must not be negative.");
    }
    const currency = AuthorizationRequest.text(fields.currency).toUpperCase();
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      throw new EvaluateInputError(
        `Currency must be a three-letter ISO 4217 code, received "${currency}".`,
      );
    }
    const resource = AuthorizationRequest.text(fields.resource);
    const environment = AuthorizationRequest.text(fields.environment);
    const workflowKey = AuthorizationRequest.text(fields.workflowKey);
    const policy = AuthorizationRequest.text(fields.policy);
    const actorId = AuthorizationRequest.text(fields.actorId);

    const context: Record<string, unknown> = {
      ...EvaluateRequest.jsonObject(fields.details, "Details"),
      ...EvaluateRequest.jsonObject(fields.additionalContext, "Additional Context"),
    };
    // The key names the workspace. A mapped org_id is never forwarded.
    delete context.org_id;

    const body: Record<string, unknown> = {
      channel: "n8n",
      action_type: actionType,
      idempotency_key: idempotencyKey,
      ...(resource ? { resource } : {}),
      ...(amount !== undefined ? { amount } : {}),
      ...(currency ? { currency } : {}),
      ...(environment ? { environment } : {}),
      ...(actorId && actorId !== DEFAULT_ACTOR_ID ? { actor_reference: actorId } : {}),
      ...(workflowKey ? { workflow_key: workflowKey } : {}),
      ...(policy ? { policy_version: policy } : {}),
      ...(Object.keys(context).length > 0 ? { context } : {}),
    };

    return {
      url: `${EvaluateRequest.baseUrl(baseUrl)}${ENFORCE_ROUTE}`,
      headers: { "Content-Type": "application/json" },
      body,
    };
  }

  private static text(value: unknown): string {
    if (value === undefined || value === null) return "";
    return String(value).trim();
  }
}
