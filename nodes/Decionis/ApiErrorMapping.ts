/**
 * Reads a failed evaluate-decision request and says what to do about it.
 * Pure, with no n8n runtime imports; the node wraps the result in a
 * NodeApiError.
 *
 * n8n throws request failures in several shapes (a NodeApiError with
 * `httpCode`, an axios-style error with `response.status`, or either nested
 * under `cause`), so every reader here tries each of them.
 */
export interface ApiFailure {
  status: number | null;
  message: string;
  description: string;
  /** Decionis's own `message` or `error` from the response body, when it sent one. */
  apiMessage: string | null;
}

const RETRY_ADVICE =
  "Run the workflow again, or turn on Retry On Fail in this node's settings. The Idempotency Key makes a retry safe: Decionis returns the same decision instead of making a new one.";

export class ApiErrorMapping {
  static describe(error: unknown): ApiFailure {
    const status = ApiErrorMapping.status(error);
    const apiMessage = ApiErrorMapping.apiMessage(error);
    const said = apiMessage ? ` Decionis said: ${apiMessage}` : "";

    if (status === 401) {
      return {
        status,
        apiMessage,
        message: "Decionis did not accept the API key (401)",
        description:
          "Check the API key in the Decionis API credential. If the key was revoked or rotated, create a new organization API key in your Decionis workspace and paste it into the credential.",
      };
    }
    if (status === 403) {
      return {
        status,
        apiMessage,
        message: "This API key is not allowed to run decisions (403)",
        description: `Use an organization API key with the decision:write scope (Observe also accepts decision:run), and check that your Decionis workspace is active.${said}`,
      };
    }
    if (status === 402) {
      return {
        status,
        apiMessage,
        message: "Your Decionis plan does not cover this decision (402)",
        description: `Your workspace has no API decision access, or it has used its allowance. Upgrade the plan in your Decionis workspace, or wait for the allowance to reset, then run the workflow again.${said}`,
      };
    }
    if (status === 400) {
      return {
        status,
        apiMessage,
        message: "Decionis could not read the request (400)",
        description: `Check Action, Amount, Policy and the JSON in Details and Additional Context.${said}`,
      };
    }
    if (status === 429) {
      return {
        status,
        apiMessage,
        message: "Decionis is limiting requests from this API key (429)",
        description: `Wait a moment before the next run. ${RETRY_ADVICE}`,
      };
    }
    if (status !== null && status >= 500) {
      return {
        status,
        apiMessage,
        message: `Decionis could not decide right now (${status})`,
        description: `Nothing was decided, so this item did not continue. ${RETRY_ADVICE}${said}`,
      };
    }
    if (status === null) {
      return {
        status,
        apiMessage,
        message: "Could not reach Decionis",
        description: `Check the Base URL in the Decionis API credential and this n8n instance's network access. ${RETRY_ADVICE}`,
      };
    }
    return {
      status,
      apiMessage,
      message: `Decionis returned HTTP ${status}`,
      description: apiMessage ?? "Check the node's settings and run the workflow again.",
    };
  }

  /** The HTTP status of a failed request, or null when no response arrived. */
  static status(error: unknown): number | null {
    for (const candidate of ApiErrorMapping.layers(error)) {
      const response = ApiErrorMapping.object(candidate.response);
      for (const value of [
        candidate.httpCode,
        response.status,
        response.statusCode,
        candidate.statusCode,
        candidate.status,
      ]) {
        const status = typeof value === "string" ? Number.parseInt(value, 10) : value;
        if (typeof status === "number" && Number.isInteger(status) && status >= 100) return status;
      }
    }
    return null;
  }

  /** Decionis's `{ message }` or `{ error }` from the response body. */
  static apiMessage(error: unknown): string | null {
    for (const candidate of ApiErrorMapping.layers(error)) {
      const response = ApiErrorMapping.object(candidate.response);
      const context = ApiErrorMapping.object(candidate.context);
      for (const raw of [response.body, response.data, context.data, candidate.error]) {
        const body = ApiErrorMapping.object(ApiErrorMapping.parse(raw));
        const message = body.message ?? body.error;
        if (typeof message === "string" && message.trim()) return message.trim();
      }
    }
    return null;
  }

  /** A text field from the response body, such as a refused claim's `reason`. */
  static bodyField(error: unknown, field: string): string | null {
    for (const candidate of ApiErrorMapping.layers(error)) {
      const response = ApiErrorMapping.object(candidate.response);
      const context = ApiErrorMapping.object(candidate.context);
      for (const raw of [response.body, response.data, context.data, candidate.error]) {
        const value = ApiErrorMapping.object(ApiErrorMapping.parse(raw))[field];
        if (typeof value === "string" && value.trim()) return value.trim();
      }
    }
    return null;
  }

  private static layers(error: unknown): Record<string, unknown>[] {
    const layers: Record<string, unknown>[] = [];
    let current: unknown = error;
    for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
      const layer = current as Record<string, unknown>;
      layers.push(layer);
      current = layer.cause;
    }
    return layers;
  }

  private static parse(value: unknown): unknown {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return undefined;
    }
  }

  private static object(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
