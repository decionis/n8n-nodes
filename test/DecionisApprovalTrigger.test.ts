import type { IDataObject, INodeExecutionData, IPollFunctions } from "n8n-workflow";
import { NodeApiError } from "n8n-workflow";
import { describe, expect, it, vi } from "vitest";

import { DecionisApprovalTrigger } from "../nodes/Decionis/DecionisApprovalTrigger.node";

function harness(options: {
  responses?: unknown[];
  error?: unknown;
  mode?: string;
  outcomes?: string;
  state?: IDataObject;
}) {
  const state: IDataObject = options.state ?? {};
  const http = vi.fn();
  if (options.error !== undefined) http.mockRejectedValue(options.error);
  for (const response of options.responses ?? []) http.mockResolvedValueOnce(response);
  const context = {
    getCredentials: async () => ({ apiKey: "dk_test", baseUrl: "https://api.decionis.com" }),
    getNodeParameter: (name: string, fallback?: unknown) =>
      name === "outcomes" ? (options.outcomes ?? fallback) : fallback,
    getWorkflowStaticData: () => state,
    getMode: () => options.mode ?? "trigger",
    getNode: () => ({
      id: "t",
      name: "Decionis Approval Trigger",
      type: "n8n-nodes-decionis.decionisApprovalTrigger",
      typeVersion: 1,
      position: [0, 0],
      parameters: {},
    }),
    helpers: {
      httpRequestWithAuthentication: http,
      returnJsonArray: (data: IDataObject[]): INodeExecutionData[] =>
        data.map((json) => ({ json })),
    },
  } as unknown as IPollFunctions;
  return { context, http, state };
}

const item = (id: string, outcome = "APPROVED") => ({
  id,
  escalation_id: `esc-${id}`,
  authorization_id: `auth-${id}`,
  outcome,
  required_next_action: "CLAIM_GRANT",
  idempotency_key: `key-${id}`,
  evaluation_id: `eval-${id}`,
  changed_at: "2026-12-16T09:00:00.000Z",
});

describe("Decionis Approval Trigger", () => {
  const { description } = new DecionisApprovalTrigger();

  it("polls with the Decionis credential and defaults to approved outcomes", () => {
    expect(description.polling).toBe(true);
    expect(description.inputs).toEqual([]);
    expect(description.credentials).toEqual([{ name: "decionisApi", required: true }]);
    const outcomes = description.properties.find((property) => property.name === "outcomes");
    expect(outcomes?.default).toBe("APPROVED");
    expect(outcomes?.required).toBe(true);
    expect(description.icon).toEqual({
      light: "file:decionis.svg",
      dark: "file:decionis.dark.svg",
    });
  });

  it("records a baseline first, then emits only new outcomes", async () => {
    const h = harness({
      responses: [
        { approvals: [item("a")] },
        { approvals: [item("c", "REJECTED"), item("b"), item("a")] },
      ],
    });
    const trigger = new DecionisApprovalTrigger();

    expect(await trigger.poll.call(h.context)).toBeNull();
    expect(h.state.seen).toEqual(["a"]);

    const emitted = await trigger.poll.call(h.context);
    expect(emitted?.[0]?.map((entry) => entry.json.id)).toEqual(["b"]);
    expect(h.state.seen).toEqual(["c", "b", "a"]);

    const [, options] = h.http.mock.calls[0] as [string, { method: string; url: string }];
    expect(h.http.mock.calls[0]?.[0]).toBe("decionisApi");
    expect(options).toMatchObject({
      method: "GET",
      url: "https://api.decionis.com/v1/automation/approvals?limit=50",
    });
  });

  it("shows the newest approval in a manual test without touching the baseline", async () => {
    const h = harness({
      mode: "manual",
      responses: [{ approvals: [item("b"), item("a")] }],
    });
    const emitted = await new DecionisApprovalTrigger().poll.call(h.context);
    expect(emitted?.[0]?.map((entry) => entry.json.id)).toEqual(["b"]);
    expect(h.state.seen).toBeUndefined();
  });

  it("emits refusals and lapses too with All Outcomes", async () => {
    const h = harness({
      outcomes: "ALL",
      state: { seen: [] },
      responses: [{ approvals: [item("b", "EXPIRED"), item("a", "REJECTED")] }],
    });
    const emitted = await new DecionisApprovalTrigger().poll.call(h.context);
    expect(emitted?.[0]?.map((entry) => entry.json.outcome)).toEqual(["REJECTED", "EXPIRED"]);
  });

  it("fails the poll with advice when Decionis refuses the key", async () => {
    const h = harness({ error: { response: { status: 401 } } });
    const failure = await new DecionisApprovalTrigger().poll
      .call(h.context)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NodeApiError);
    expect((failure as NodeApiError).message).toMatch(/did not accept the API key/);
  });
});
