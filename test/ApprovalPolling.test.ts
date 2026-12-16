import { describe, expect, it } from "vitest";

import { ApprovalPolling } from "../nodes/Decionis/ApprovalPolling";

function approval(id: string, outcome: string) {
  return {
    id,
    escalation_id: `esc-${id}`,
    authorization_id: `auth-${id}`,
    outcome,
    required_next_action: outcome === "APPROVED" ? "CLAIM_GRANT" : "STOP",
    idempotency_key: `key-${id}`,
    evaluation_id: `eval-${id}`,
    changed_at: "2026-12-16T09:00:00.000Z",
  };
}

/** Newest first, as Decionis lists them. */
const page = (...items: ReturnType<typeof approval>[]) => ({ approvals: items });

describe("ApprovalPolling", () => {
  it("asks for one page of approvals from the credential's base URL", () => {
    expect(ApprovalPolling.url("https://api.decionis.com/")).toBe(
      "https://api.decionis.com/v1/automation/approvals?limit=50",
    );
    expect(ApprovalPolling.url("")).toBe(
      "https://api.decionis.com/v1/automation/approvals?limit=50",
    );
  });

  it("records what is already there on the first poll and emits nothing", () => {
    const result = ApprovalPolling.next(
      page(approval("b", "APPROVED"), approval("a", "APPROVED")),
      {},
      {
        filter: "APPROVED",
        manual: false,
      },
    );
    expect(result).toEqual({ emit: [], seen: ["b", "a"] });
  });

  it("emits only new outcomes, oldest first, and remembers every new id", () => {
    const result = ApprovalPolling.next(
      page(
        approval("d", "APPROVED"),
        approval("c", "REJECTED"),
        approval("b", "APPROVED"),
        approval("a", "APPROVED"),
      ),
      { seen: ["a"] },
      { filter: "APPROVED", manual: false },
    );
    expect(result.emit.map((item) => item.id)).toEqual(["b", "d"]);
    expect(result.seen).toEqual(["d", "c", "b", "a"]);
  });

  it("emits every new outcome with All Outcomes", () => {
    const result = ApprovalPolling.next(
      page(approval("c", "GRANT_EXPIRED"), approval("b", "REJECTED"), approval("a", "APPROVED")),
      { seen: ["a"] },
      { filter: "ALL", manual: false },
    );
    expect(result.emit.map((item) => [item.id, item.outcome])).toEqual([
      ["b", "REJECTED"],
      ["c", "GRANT_EXPIRED"],
    ]);
  });

  it("leaves the state alone when nothing is new", () => {
    const result = ApprovalPolling.next(
      page(approval("a", "APPROVED")),
      { seen: ["a"] },
      {
        filter: "APPROVED",
        manual: false,
      },
    );
    expect(result).toEqual({ emit: [], seen: null });
  });

  it("keeps a bounded set of seen ids", () => {
    const old = Array.from({ length: ApprovalPolling.SEEN_LIMIT }, (_, index) => `old-${index}`);
    const result = ApprovalPolling.next(
      page(approval("new", "APPROVED")),
      { seen: old },
      {
        filter: "APPROVED",
        manual: false,
      },
    );
    expect(result.seen).toHaveLength(ApprovalPolling.SEEN_LIMIT);
    expect(result.seen?.[0]).toBe("new");
    expect(result.seen).not.toContain(`old-${ApprovalPolling.SEEN_LIMIT - 1}`);
  });

  it("shows the newest matching outcome in a manual test and changes nothing", () => {
    const result = ApprovalPolling.next(
      page(approval("c", "REJECTED"), approval("b", "APPROVED"), approval("a", "APPROVED")),
      { seen: ["a", "b", "c"] },
      { filter: "APPROVED", manual: true },
    );
    expect(result.emit.map((item) => item.id)).toEqual(["b"]);
    expect(result.seen).toBeNull();
  });

  it("emits exactly the fields Decionis lists, and skips entries without an id", () => {
    const items = ApprovalPolling.items({
      approvals: [
        { ...approval("a", "APPROVED"), extra: "ignored" },
        { outcome: "APPROVED" },
        null,
      ],
    });
    expect(items).toEqual([approval("a", "APPROVED")]);
    expect(ApprovalPolling.items("not json")).toEqual([]);
  });

  it("defaults the outcome filter to Approved", () => {
    expect(ApprovalPolling.filter(undefined)).toBe("APPROVED");
    expect(ApprovalPolling.filter("ALL")).toBe("ALL");
    expect(ApprovalPolling.filter("anything")).toBe("APPROVED");
  });
});
