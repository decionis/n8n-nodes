/**
 * The request the Decionis node sends to POST /v1/protocol/evaluate-decision.
 *
 * Pure mapping with no n8n runtime imports, so every field is unit-testable.
 * The body never carries `org_id`: an organization API key names its
 * workspace, and the route refuses an `org_id` that is not a UUID.
 */

/** Raised for a field value the node cannot turn into a request. */
export class EvaluateInputError extends Error {}

const INVALID_JSON = Symbol("INVALID_JSON");

/** `SHADOW` is Observe and `ENFORCEMENT` is Enforce in the node's Mode option. */
export type EvaluateMode = "SHADOW" | "ENFORCEMENT";

export interface EvaluateFieldValues {
  decisionType?: unknown;
  mode?: unknown;
  amount?: unknown;
  currency?: unknown;
  details?: unknown;
  additionalContext?: unknown;
  actorId?: unknown;
  actorType?: unknown;
  resource?: unknown;
  workflowKey?: unknown;
  policy?: unknown;
  idempotencyKey?: unknown;
}

export interface EvaluateRequestShape {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export const DEFAULT_BASE_URL = "https://api.decionis.com";
export const EVALUATE_PATH = "/v1/protocol/evaluate-decision";

export class EvaluateRequest {
  /** Enforce is the default: anything but an explicit SHADOW is Enforce. */
  static mode(value: unknown): EvaluateMode {
    return EvaluateRequest.text(value).toUpperCase() === "SHADOW" ? "SHADOW" : "ENFORCEMENT";
  }

  static baseUrl(value: unknown): string {
    return (EvaluateRequest.text(value) || DEFAULT_BASE_URL).replace(/\/+$/, "");
  }

  /**
   * Empty input omits the amount. A value that is not a number fails loudly:
   * a gate must not decide without the amount the workflow mapped.
   */
  static amount(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new EvaluateInputError("Amount must be a finite number.");
      return value;
    }
    const text = EvaluateRequest.text(value);
    if (!text) return undefined;
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      throw new EvaluateInputError(`Amount must be a number, received "${text}".`);
    }
    return parsed;
  }

  /**
   * Reads a JSON field. An object passes through, JSON text is parsed, and
   * empty input is {}. Anything that is not a JSON object fails with the
   * field's name, so the operator knows which field to fix.
   */
  static jsonObject(value: unknown, field: string): Record<string, unknown> {
    if (value === undefined || value === null) return {};
    if (EvaluateRequest.isObject(value)) return value;
    const text = EvaluateRequest.text(value);
    if (!text) return {};
    const parsed = EvaluateRequest.parseJson(text);
    if (parsed === INVALID_JSON) {
      throw new EvaluateInputError(`${field} must be valid JSON.`);
    }
    if (!EvaluateRequest.isObject(parsed)) {
      throw new EvaluateInputError(`${field} must be a JSON object.`);
    }
    return parsed;
  }

  /**
   * The Details field's name/value pairs as one object. Pairs with no name
   * are skipped; a repeated name keeps its last value.
   */
  static pairs(value: unknown): Record<string, unknown> {
    const rows = EvaluateRequest.isObject(value) ? value.detail : undefined;
    const out: Record<string, unknown> = {};
    if (!Array.isArray(rows)) return out;
    for (const row of rows) {
      if (!EvaluateRequest.isObject(row)) continue;
      const name = EvaluateRequest.text(row.name);
      if (name) out[name] = row.value;
    }
    return out;
  }

  /** JSON.parse that answers INVALID_JSON instead of throwing. */
  private static parseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return INVALID_JSON;
    }
  }

  static build(baseUrl: unknown, fields: EvaluateFieldValues): EvaluateRequestShape {
    const decisionType = EvaluateRequest.text(fields.decisionType);
    if (!decisionType) throw new EvaluateInputError("Action is required.");
    if (decisionType.length > 120) {
      throw new EvaluateInputError("Action must be 120 characters or fewer.");
    }

    const amount = EvaluateRequest.amount(fields.amount);
    const currency = EvaluateRequest.text(fields.currency).toUpperCase();
    const resource = EvaluateRequest.text(fields.resource);
    const workflowKey = EvaluateRequest.text(fields.workflowKey);
    const policy = EvaluateRequest.text(fields.policy);
    const idempotencyKey = EvaluateRequest.text(fields.idempotencyKey);

    const context: Record<string, unknown> = {
      ...EvaluateRequest.jsonObject(fields.details, "Details"),
      ...EvaluateRequest.jsonObject(fields.additionalContext, "Additional Context"),
      ...(amount !== undefined ? { amount } : {}),
      ...(currency ? { currency } : {}),
      ...(resource ? { resource } : {}),
      actor: {
        id: EvaluateRequest.text(fields.actorId) || "n8n-workflow",
        type: EvaluateRequest.text(fields.actorType) || "AUTOMATION",
      },
      source_system: "n8n",
      integration_surface: "decionis_n8n_node",
    };
    // The key names the workspace. A mapped org_id is never forwarded.
    delete context.org_id;

    const body: Record<string, unknown> = {
      decision_type: decisionType,
      mode: EvaluateRequest.mode(fields.mode),
      channel: "n8n",
      ...(amount !== undefined ? { amount } : {}),
      ...(workflowKey ? { workflow_key: workflowKey } : {}),
      ...(policy ? { policy_id: policy } : {}),
      context,
    };

    return {
      url: `${EvaluateRequest.baseUrl(baseUrl)}${EVALUATE_PATH}`,
      headers: {
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body,
    };
  }

  private static text(value: unknown): string {
    if (value === undefined || value === null) return "";
    return String(value).trim();
  }

  private static isObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }
}
