import { ApiErrorMapping } from "./ApiErrorMapping";
import type { ApprovalItem, OutcomeFilter } from "./ApprovalPolling";
import { ApprovalPolling } from "./ApprovalPolling";
import { EvaluateRequest } from "./EvaluateRequest";

/**
 * What the Decionis Instant Approval Trigger sends and receives. Pure, with no
 * n8n runtime imports.
 *
 * - Register: POST /v1/automation/webhooks { url, event: "approval.outcome" }
 * - Check: GET /v1/automation/webhooks/{id} (404 means it is gone)
 * - Remove: DELETE /v1/automation/webhooks/{id} (idempotent)
 *
 * Decionis then POSTs an `approval.outcome` body to the n8n webhook URL each
 * time an approval this API key asked for settles. The item it becomes has the
 * same shape as the polling trigger's, so downstream mappings work with either.
 */
export const WEBHOOKS_PATH = "/v1/automation/webhooks";
export const APPROVAL_EVENT = "approval.outcome";

export const HOST_NOT_ALLOWED_MESSAGE =
  "Instant approvals need n8n Cloud, because Decionis only delivers to known platform hosts. On self-hosted n8n, use Decionis Approval Trigger: it checks every minute, well inside the five minutes an approval can be claimed.";

export interface WebhookFailure {
  status: number | null;
  message: string;
  description: string;
}

export class ApprovalWebhook {
  static registerUrl(baseUrl: unknown): string {
    return `${EvaluateRequest.baseUrl(baseUrl)}${WEBHOOKS_PATH}`;
  }

  static subscriptionUrl(baseUrl: unknown, id: string): string {
    return `${ApprovalWebhook.registerUrl(baseUrl)}/${encodeURIComponent(id)}`;
  }

  static registerBody(webhookUrl: string): Record<string, string> {
    return { url: webhookUrl, event: APPROVAL_EVENT };
  }

  /** The subscription id Decionis returned on registration, or null. */
  static subscriptionId(response: unknown): string | null {
    const subscription = ApprovalWebhook.object(ApprovalWebhook.object(response).subscription);
    return typeof subscription.id === "string" && subscription.id !== "" ? subscription.id : null;
  }

  /** True when a failed check means the subscription no longer exists. */
  static isGone(error: unknown): boolean {
    const status = ApiErrorMapping.status(error);
    return status === 404 || status === 410;
  }

  /** What to tell the user when registration fails. */
  static registrationFailure(error: unknown): WebhookFailure {
    const status = ApiErrorMapping.status(error);
    if (
      status === 400 &&
      ApiErrorMapping.bodyField(error, "error") === "AUTOMATION_WEBHOOK_HOST_NOT_ALLOWED"
    ) {
      return {
        status,
        message: "Instant approvals need n8n Cloud",
        description: HOST_NOT_ALLOWED_MESSAGE,
      };
    }
    const failure = ApiErrorMapping.describe(error);
    return { status: failure.status, message: failure.message, description: failure.description };
  }

  /**
   * The item an `approval.outcome` delivery becomes, or null when the body is
   * not one. `id` is the escalation and outcome, as in the polling trigger, so a
   * retried delivery of the same outcome carries the same id.
   */
  static item(body: unknown): ApprovalItem | null {
    const data = ApprovalWebhook.object(body);
    if (data.type !== APPROVAL_EVENT) return null;
    const escalationId = ApprovalWebhook.textOrNull(data.escalation_id);
    const outcome = ApprovalWebhook.textOrNull(data.outcome);
    if (escalationId === null || outcome === null) return null;
    return {
      id: `${escalationId}:${outcome}`,
      escalation_id: escalationId,
      authorization_id: null,
      outcome,
      required_next_action: outcome === "APPROVED" ? "CLAIM_GRANT" : "STOP",
      idempotency_key: ApprovalWebhook.textOrNull(data.idempotency_key),
      evaluation_id: ApprovalWebhook.textOrNull(data.evaluation_id),
      changed_at: ApprovalWebhook.textOrNull(data.occurred_at),
    };
  }

  /** The item to emit for a delivery, or null when it is filtered out or unreadable. */
  static emit(body: unknown, filter: OutcomeFilter): ApprovalItem | null {
    const item = ApprovalWebhook.item(body);
    if (item === null || !ApprovalPolling.matches(item, filter)) return null;
    return item;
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
