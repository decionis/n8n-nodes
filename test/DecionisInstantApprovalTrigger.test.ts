import type {
  IDataObject,
  IHookFunctions,
  INodeExecutionData,
  IWebhookFunctions,
} from "n8n-workflow";
import { NodeApiError } from "n8n-workflow";
import { describe, expect, it, vi } from "vitest";

import { ApprovalWebhook, HOST_NOT_ALLOWED_MESSAGE } from "../nodes/Decionis/ApprovalWebhook";
import { DecionisInstantApprovalTrigger } from "../nodes/Decionis/DecionisInstantApprovalTrigger.node";

const node = {
  id: "t",
  name: "Decionis Instant Approval Trigger",
  type: "n8n-nodes-decionis.decionisInstantApprovalTrigger",
  typeVersion: 1,
  position: [0, 0],
  parameters: {},
};

function hook(options: {
  state?: IDataObject;
  response?: unknown;
  error?: unknown;
  webhookUrl?: string;
}) {
  const state: IDataObject = options.state ?? {};
  const http = vi.fn();
  if (options.error !== undefined) http.mockRejectedValue(options.error);
  else http.mockResolvedValue(options.response ?? {});
  const context = {
    getCredentials: async () => ({ apiKey: "dk_test", baseUrl: "https://api.decionis.com/" }),
    getWorkflowStaticData: () => state,
    getNodeWebhookUrl: () => options.webhookUrl ?? "https://acme.app.n8n.cloud/webhook/abc/webhook",
    getNode: () => node,
    helpers: { httpRequestWithAuthentication: http },
  } as unknown as IHookFunctions;
  return { context, http, state };
}

function delivery(body: unknown, outcomes?: string) {
  const context = {
    getBodyData: () => body as IDataObject,
    getNodeParameter: (name: string, fallback?: unknown) =>
      name === "outcomes" ? (outcomes ?? fallback) : fallback,
    helpers: {
      returnJsonArray: (data: IDataObject[]): INodeExecutionData[] =>
        data.map((json) => ({ json })),
    },
  } as unknown as IWebhookFunctions;
  return context;
}

const outcome = (value: string) => ({
  type: "approval.outcome",
  id: "55555555-5555-4555-8555-555555555555",
  org_id: "11111111-1111-4111-8111-111111111111",
  escalation_id: "33333333-3333-4333-8333-333333333333",
  evaluation_id: "44444444-4444-4444-8444-444444444444",
  idempotency_key: "INV-2026-4471",
  outcome: value,
  occurred_at: "2026-12-16T09:12:00.000Z",
});

describe("Decionis Instant Approval Trigger", () => {
  const trigger = new DecionisInstantApprovalTrigger();
  const methods = trigger.webhookMethods.default;

  it("is a webhook trigger on the Decionis credential that defaults to approved outcomes", () => {
    const { description } = trigger;
    expect(description.polling).toBeUndefined();
    expect(description.webhooks).toEqual([
      { name: "default", httpMethod: "POST", responseMode: "onReceived", path: "webhook" },
    ]);
    expect(description.credentials).toEqual([{ name: "decionisApi", required: true }]);
    const outcomes = description.properties.find((property) => property.name === "outcomes");
    expect(outcomes?.default).toBe("APPROVED");
    expect(outcomes?.required).toBe(true);
    expect(description.icon).toEqual({
      light: "file:decionis.svg",
      dark: "file:decionis.dark.svg",
    });
  });

  it("registers the n8n webhook URL for approval outcomes and remembers the subscription", async () => {
    const h = hook({
      response: { subscription: { id: "sub-1", event_name: "approval.outcome", platform: "n8n" } },
    });
    expect(await methods.create.call(h.context)).toBe(true);
    expect(h.state.subscriptionId).toBe("sub-1");
    expect(h.http).toHaveBeenCalledWith("decionisApi", {
      method: "POST",
      url: "https://api.decionis.com/v1/automation/webhooks",
      headers: { "Content-Type": "application/json" },
      body: { url: "https://acme.app.n8n.cloud/webhook/abc/webhook", event: "approval.outcome" },
      json: true,
    });
  });

  it("tells a self-hosted instance to use the polling trigger when the host is refused", async () => {
    const h = hook({
      error: {
        response: {
          status: 400,
          data: {
            error: "AUTOMATION_WEBHOOK_HOST_NOT_ALLOWED",
            message: "Webhook host is not allowed.",
          },
        },
      },
      webhookUrl: "https://n8n.internal.example/webhook/abc/webhook",
    });
    const failure = await methods.create.call(h.context).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NodeApiError);
    expect((failure as NodeApiError).message).toBe("Instant approvals need n8n Cloud");
    expect((failure as NodeApiError).description).toBe(HOST_NOT_ALLOWED_MESSAGE);
    expect(HOST_NOT_ALLOWED_MESSAGE).toMatch(/use Decionis Approval Trigger/);
    expect(h.state.subscriptionId).toBeUndefined();
  });

  it("checks the stored subscription, and treats a 404 as gone", async () => {
    expect(await methods.checkExists.call(hook({}).context)).toBe(false);

    const present = hook({ state: { subscriptionId: "sub-1" }, response: { subscription: {} } });
    expect(await methods.checkExists.call(present.context)).toBe(true);
    expect(present.http).toHaveBeenCalledWith("decionisApi", {
      method: "GET",
      url: "https://api.decionis.com/v1/automation/webhooks/sub-1",
      json: true,
    });

    const gone = hook({ state: { subscriptionId: "sub-1" }, error: { response: { status: 404 } } });
    expect(await methods.checkExists.call(gone.context)).toBe(false);
    expect(gone.state.subscriptionId).toBeUndefined();

    const down = hook({ state: { subscriptionId: "sub-1" }, error: { response: { status: 503 } } });
    await expect(methods.checkExists.call(down.context)).rejects.toBeTruthy();
  });

  it("removes the subscription and forgets it, even when Decionis already removed it", async () => {
    const h = hook({ state: { subscriptionId: "sub-1" }, response: { removed: true } });
    expect(await methods.delete.call(h.context)).toBe(true);
    expect(h.http).toHaveBeenCalledWith("decionisApi", {
      method: "DELETE",
      url: "https://api.decionis.com/v1/automation/webhooks/sub-1",
      json: true,
    });
    expect(h.state.subscriptionId).toBeUndefined();

    const gone = hook({ state: { subscriptionId: "sub-2" }, error: { response: { status: 404 } } });
    expect(await methods.delete.call(gone.context)).toBe(true);
    expect(gone.state.subscriptionId).toBeUndefined();

    const down = hook({ state: { subscriptionId: "sub-3" }, error: { response: { status: 503 } } });
    expect(await methods.delete.call(down.context)).toBe(false);
    expect(down.state.subscriptionId).toBe("sub-3");
  });

  it("emits the polling trigger's item shape for an approved outcome", async () => {
    const result = await trigger.webhook.call(delivery(outcome("APPROVED")));
    expect(result.workflowData?.[0]?.map((entry) => entry.json)).toEqual([
      {
        id: "33333333-3333-4333-8333-333333333333:APPROVED",
        escalation_id: "33333333-3333-4333-8333-333333333333",
        authorization_id: null,
        outcome: "APPROVED",
        required_next_action: "CLAIM_GRANT",
        idempotency_key: "INV-2026-4471",
        evaluation_id: "44444444-4444-4444-8444-444444444444",
        changed_at: "2026-12-16T09:12:00.000Z",
      },
    ]);
  });

  it("starts nothing for a filtered-out or unreadable delivery", async () => {
    expect(await trigger.webhook.call(delivery(outcome("REJECTED")))).toEqual({});
    expect(await trigger.webhook.call(delivery({ type: "decision.resolved" }))).toEqual({});
    expect(await trigger.webhook.call(delivery({ type: "approval.outcome" }))).toEqual({});

    const all = await trigger.webhook.call(delivery(outcome("REJECTED"), "ALL"));
    expect(all.workflowData?.[0]?.[0]?.json).toMatchObject({
      outcome: "REJECTED",
      required_next_action: "STOP",
    });
  });

  it("reads the subscription id and only treats 404 or 410 as gone", () => {
    expect(ApprovalWebhook.subscriptionId({ subscription: { id: "x" } })).toBe("x");
    expect(ApprovalWebhook.subscriptionId({})).toBeNull();
    expect(ApprovalWebhook.isGone({ response: { status: 410 } })).toBe(true);
    expect(ApprovalWebhook.isGone({ response: { status: 500 } })).toBe(false);
  });
});
