import { EvaluateRequest } from "./EvaluateRequest";

/**
 * What the Decionis Approval Trigger does with each poll of
 * GET /v1/automation/approvals. Pure, with no n8n runtime imports.
 *
 * Decionis lists settled approvals asked for by this API key, newest first.
 * Each outcome has its own `id`, so the trigger remembers the ids it has seen
 * and emits only new ones. The first poll after activation records what is
 * already there and emits nothing, so turning the workflow on never replays
 * old approvals.
 */
export type OutcomeFilter = "APPROVED" | "ALL";

export interface ApprovalItem {
  id: string;
  escalation_id: string | null;
  authorization_id: string | null;
  outcome: string | null;
  required_next_action: string | null;
  idempotency_key: string | null;
  evaluation_id: string | null;
  changed_at: string | null;
}

export interface PollState {
  seen?: unknown;
}

export interface PollResult {
  /** Items to emit, oldest first. */
  emit: ApprovalItem[];
  /** The ids to remember, or null to leave the state as it is. */
  seen: string[] | null;
}

export const APPROVALS_PATH = "/v1/automation/approvals";

export class ApprovalPolling {
  /** Approvals asked for per poll. More new outcomes than this between polls are not all seen. */
  static readonly PAGE = 50;
  /** Ids remembered between polls; comfortably more than one page. */
  static readonly SEEN_LIMIT = 500;

  static url(baseUrl: unknown): string {
    return `${EvaluateRequest.baseUrl(baseUrl)}${APPROVALS_PATH}?limit=${ApprovalPolling.PAGE}`;
  }

  static filter(value: unknown): OutcomeFilter {
    return String(value ?? "").toUpperCase() === "ALL" ? "ALL" : "APPROVED";
  }

  /** The approvals in a response, newest first, skipping any without an id. */
  static items(response: unknown): ApprovalItem[] {
    const body = ApprovalPolling.object(response);
    const list = Array.isArray(body.approvals) ? body.approvals : [];
    return list
      .map((entry) => ApprovalPolling.object(entry))
      .filter((entry) => typeof entry.id === "string" && entry.id !== "")
      .map((entry) => ({
        id: entry.id as string,
        escalation_id: ApprovalPolling.textOrNull(entry.escalation_id),
        authorization_id: ApprovalPolling.textOrNull(entry.authorization_id),
        outcome: ApprovalPolling.textOrNull(entry.outcome),
        required_next_action: ApprovalPolling.textOrNull(entry.required_next_action),
        idempotency_key: ApprovalPolling.textOrNull(entry.idempotency_key),
        evaluation_id: ApprovalPolling.textOrNull(entry.evaluation_id),
        changed_at: ApprovalPolling.textOrNull(entry.changed_at),
      }));
  }

  static matches(item: ApprovalItem, filter: OutcomeFilter): boolean {
    return filter === "ALL" || item.outcome === "APPROVED";
  }

  static next(
    response: unknown,
    state: PollState,
    options: { filter: OutcomeFilter; manual: boolean },
  ): PollResult {
    const items = ApprovalPolling.items(response);

    // A manual test shows the newest matching outcome and changes nothing.
    if (options.manual) {
      const newest = items.find((item) => ApprovalPolling.matches(item, options.filter));
      return { emit: newest ? [newest] : [], seen: null };
    }

    const ids = items.map((item) => item.id);
    if (!Array.isArray(state.seen)) {
      return { emit: [], seen: ids.slice(0, ApprovalPolling.SEEN_LIMIT) };
    }

    const seen = new Set(state.seen.filter((id): id is string => typeof id === "string"));
    const fresh = items.filter((item) => !seen.has(item.id));
    if (fresh.length === 0) return { emit: [], seen: null };

    return {
      emit: fresh.filter((item) => ApprovalPolling.matches(item, options.filter)).reverse(),
      // Every new id is remembered, matching or not, so a filter change never replays.
      seen: [...fresh.map((item) => item.id), ...seen].slice(0, ApprovalPolling.SEEN_LIMIT),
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
