import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IExecuteFunctions, INode, INodeExecutionData } from "n8n-workflow";
import { NodeApiError } from "n8n-workflow";
import { describe, expect, it, vi } from "vitest";

import { Decionis } from "../nodes/Decionis/Decionis.node";

const packageJson = JSON.parse(
  readFileSync(join(__dirname, "..", "package.json"), "utf8"),
) as Record<string, unknown>;

const NODE: INode = {
  id: "node-1",
  name: "Decionis",
  type: "n8n-nodes-decionis.decionis",
  typeVersion: 2,
  position: [0, 0],
  parameters: {},
};

const EVALUATION = {
  evaluation_id: "4f1f9a52-1f3e-4c55-9d1a-3d0f1b9c2a10",
  dossier_id: "8b6f0e1c-2a4d-4e8f-9b1a-6c3d2e1f0a9b",
  policy_version: "refunds-v3",
  mode: "ENFORCEMENT",
  reason_codes: ["AMOUNT_ABOVE_LIMIT"],
  policy_evaluation: {
    selected_rule_name: "Refunds over 500 need a manager",
    selected_rule_rationale: "Refund policy section 4.2",
  },
  verification: {
    verification_url: "https://api.decionis.com/v1/verify/dossiers/8b6f0e1c?sig=abc",
  },
};

interface Harness {
  context: IExecuteFunctions;
  http: ReturnType<typeof vi.fn>;
}

function harness(options: {
  params?: Record<string, unknown>;
  items?: INodeExecutionData[];
  responses?: unknown[];
  error?: unknown;
  continueOnFail?: boolean;
  /** "context": isToolExecution() says so; "type": an older n8n's tool copy of the node. */
  asTool?: "context" | "type";
}): Harness {
  const params: Record<string, unknown> = {
    mode: "ENFORCEMENT",
    decisionType: "ISSUE_REFUND",
    amount: "",
    currency: "",
    details: "{}",
    idempotencyKey: "",
    options: {},
    ...options.params,
  };
  const items = options.items ?? [{ json: { order_id: "ord_1" } }];
  const http = vi.fn();
  if (options.error !== undefined) http.mockRejectedValue(options.error);
  for (const response of options.responses ?? []) http.mockResolvedValueOnce(response);

  const context = {
    getInputData: () => items,
    getNodeParameter: (name: string, itemIndex: number, fallback?: unknown) => {
      const value = params[name];
      if (typeof value === "function") return (value as (index: number) => unknown)(itemIndex);
      return value ?? fallback;
    },
    getCredentials: async () => ({ apiKey: "dk_test", baseUrl: "https://api.decionis.com/" }),
    getNode: () =>
      options.asTool === "type" ? { ...NODE, type: "n8n-nodes-decionis.decionisTool" } : NODE,
    getExecutionId: () => "exec-7",
    continueOnFail: () => options.continueOnFail ?? false,
    ...(options.asTool === "context" ? { isToolExecution: () => true } : {}),
    helpers: { httpRequestWithAuthentication: http },
  } as unknown as IExecuteFunctions;
  return { context, http };
}

async function run(h: Harness): Promise<INodeExecutionData[][]> {
  return new Decionis().execute.call(h.context);
}

function requestOf(h: Harness, call = 0) {
  const [credential, options] = h.http.mock.calls[call] as [
    string,
    { method: string; url: string; headers: Record<string, string>; body: Record<string, unknown> },
  ];
  return { credential, ...options };
}

describe("Decionis node description", () => {
  const { description } = new Decionis();

  it("is named Decionis and requires the Decionis API credential", () => {
    expect(description.displayName).toBe("Decionis");
    expect(description.name).toBe("decionis");
    expect(description.icon).toEqual({
      light: "file:decionis.svg",
      dark: "file:decionis.dark.svg",
    });
    expect(description.credentials).toEqual([{ name: "decionisApi", required: true }]);
  });

  it("has one input, and Allow, Escalate and Block unless it claims or records", () => {
    expect(description.inputs).toHaveLength(1);
    const outputs = String(description.outputs);
    expect(outputs).toMatch(/^=\{\{.*\}\}$/);
    expect(outputs).toContain('["claimGrant","recordResult"].includes($parameter["operation"])');
    expect(outputs).toContain(
      '[{"type":"main","displayName":"Allow"},{"type":"main","displayName":"Escalate"},{"type":"main","displayName":"Block"}]',
    );
  });

  it("defaults to Evaluate, so a workflow saved without an operation keeps its behaviour", () => {
    const operation = description.properties.find((property) => property.name === "operation");
    expect(operation?.default).toBe("evaluate");
    expect(operation?.options?.map((option) => (option as { value: string }).value)).toEqual([
      "evaluate",
      "claimGrant",
      "recordResult",
    ]);
    const mode = description.properties.find((property) => property.name === "mode");
    expect(mode?.displayOptions).toEqual({ show: { operation: ["evaluate"] } });
  });

  it("offers Enforce and Observe, with Enforce the default", () => {
    const mode = description.properties.find((property) => property.name === "mode");
    expect(mode?.default).toBe("ENFORCEMENT");
    expect(mode?.options).toEqual([
      expect.objectContaining({
        name: "Enforce (Intercept)",
        value: "ENFORCEMENT",
      }),
      expect.objectContaining({
        name: "Observe (Shadow)",
        value: "SHADOW",
      }),
    ]);
  });

  it("keeps optional Evaluate fields under Additional Fields, with typed Details", () => {
    // n8n verification: a top-level field is required or lives in a collection,
    // and facts are typed parameters rather than a free-form JSON field.
    const additional = description.properties.find(
      (property) => property.name === "additionalFields",
    );
    expect(additional?.type).toBe("collection");
    const fields = (additional?.options ?? []) as Array<{ name: string; type: string }>;
    expect(fields.map((field) => field.name)).toEqual([
      "amount",
      "currency",
      "details",
      "idempotencyKey",
    ]);
    expect(fields.find((field) => field.name === "details")?.type).toBe("fixedCollection");
    for (const name of ["amount", "currency", "details", "idempotencyKey", "reference"]) {
      expect(description.properties.find((property) => property.name === name)).toBeUndefined();
    }
  });

  it("requires Outcome on Record Result and keeps Reference under its Options", () => {
    const outcome = description.properties.find((property) => property.name === "outcome");
    expect(outcome?.required).toBe(true);
    const recordOptions = description.properties.find(
      (property) => property.name === "recordOptions",
    );
    expect(recordOptions?.type).toBe("collection");
    expect((recordOptions?.options ?? []).map((option) => option.name)).toEqual(["reference"]);
  });

  it("asks for no organization ID anywhere", () => {
    const names = JSON.stringify(description.properties);
    expect(names).not.toMatch(/org_?id|organization id/i);
  });

  it("matches the dist paths and keywords n8n reads from package.json", () => {
    const n8n = packageJson.n8n as { credentials: string[]; nodes: string[] };
    expect(n8n.nodes).toEqual([
      "dist/nodes/Decionis/Decionis.node.js",
      "dist/nodes/Decionis/DecionisApprovalTrigger.node.js",
      "dist/nodes/Decionis/DecionisInstantApprovalTrigger.node.js",
    ]);
    expect(n8n.credentials).toEqual(["dist/credentials/DecionisApi.credentials.js"]);
    expect(packageJson.keywords).toContain("n8n-community-node-package");
    expect(packageJson.name).toBe("n8n-nodes-decionis");
    expect(packageJson.dependencies).toBeUndefined();
    expect(packageJson.peerDependencies).toEqual({ "n8n-workflow": "*" });
  });

  it("meets the package checks n8n verification makes", () => {
    // n8n verifies only MIT-licensed packages with no runtime dependencies, an
    // author with an email, and lint from @n8n/node-cli 0.23.0 or later.
    expect(packageJson.license).toBe("MIT");
    expect(packageJson.author).toMatchObject({
      name: "Decionis, Inc.",
      email: "support@decionis.com",
    });
    expect((packageJson.devDependencies as Record<string, string>)["@n8n/node-cli"]).toBeDefined();
    expect((packageJson.scripts as Record<string, string>).lint).toBe("n8n-node lint");
    expect(packageJson.repository).toEqual({
      type: "git",
      url: "git+https://github.com/decionis/n8n-nodes.git",
    });
    // An AI agent in n8n can call the node as a tool.
    expect(description.usableAsTool).toBe(true);
  });
});

const AUTHORIZATION = {
  authorization_id: "6a0d4c1e-6b0b-5c1f-8a1e-0f2b3c4d5e6f",
  binding: true,
  reason: null,
  message: null,
  reason_codes: [],
  escalation_id: null,
  escalation_expires_at: null,
  grant_id: null,
  decision_id: "4f1f9a52-1f3e-4c55-9d1a-3d0f1b9c2a10",
  dossier_id: "8b6f0e1c-2a4d-4e8f-9b1a-6c3d2e1f0a9b",
  policy_version: "refunds-v3",
};

describe("Decionis node as an AI Agent tool", () => {
  // An AI Agent reads only a tool's first output (n8n core, mapResult:
  // result?.[0]). On three outputs, a blocked or escalated call would reach
  // the agent as an empty result.
  const answers = () => [
    { ...AUTHORIZATION, verdict: "ALLOW", required_next_action: "CONTINUE", grant_id: "g-1" },
    {
      ...AUTHORIZATION,
      verdict: "ESCALATE",
      required_next_action: "AWAIT_APPROVAL",
      escalation_id: "33333333-3333-4333-8333-333333333333",
    },
    { ...AUTHORIZATION, verdict: "BLOCK", required_next_action: "STOP", reason: "AMOUNT_LIMIT" },
  ];
  const items = () => [{ json: { n: 1 } }, { json: { n: 2 } }, { json: { n: 3 } }];

  it.each(["context", "type"] as const)(
    "returns every item on the first output, in input order (%s)",
    async (asTool) => {
      const outputs = await run(harness({ items: items(), responses: answers(), asTool }));

      expect(outputs).toHaveLength(1);
      expect(outputs[0]?.map((item) => item.json.input)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
      expect(outputs[0]?.map((item) => item.json.verdict)).toEqual(["ALLOW", "ESCALATE", "BLOCK"]);
      expect(outputs[0]?.[2]?.json).toMatchObject({ next_step: "STOP", reason: "AMOUNT_LIMIT" });
    },
  );

  it("keeps Allow, Escalate and Block as separate outputs in a workflow", async () => {
    const outputs = await run(harness({ items: items(), responses: answers() }));

    expect(outputs.map((output) => output.length)).toEqual([1, 1, 1]);
  });
});

describe("Decionis node routing in Enforce", () => {
  it("routes on the next step: continue, await approval, notify and stop, stop", async () => {
    const h = harness({
      items: [{ json: { n: 1 } }, { json: { n: 2 } }, { json: { n: 3 } }, { json: { n: 4 } }],
      responses: [
        { ...AUTHORIZATION, verdict: "ALLOW", required_next_action: "CONTINUE", grant_id: "g-1" },
        {
          ...AUTHORIZATION,
          verdict: "ESCALATE",
          required_next_action: "AWAIT_APPROVAL",
          escalation_id: "33333333-3333-4333-8333-333333333333",
          escalation_expires_at: "2026-12-17T09:00:00.000Z",
        },
        {
          ...AUTHORIZATION,
          verdict: "ESCALATE",
          required_next_action: "NOTIFY_AND_STOP",
          reason: "APPROVER_NOT_CONFIGURED",
          message: "This rule names nobody who can approve with a passkey.",
        },
        { ...AUTHORIZATION, verdict: "BLOCK", required_next_action: "STOP" },
      ],
    });
    const [allow, escalate, block] = await run(h);

    expect(allow.map((item) => item.json.input)).toEqual([{ n: 1 }]);
    expect(escalate.map((item) => item.json.input)).toEqual([{ n: 2 }, { n: 3 }]);
    expect(block.map((item) => item.json.input)).toEqual([{ n: 4 }]);
    expect(allow[0]?.json).toMatchObject({
      verdict: "ALLOW",
      binding: true,
      next_step: "CONTINUE",
      grant_id: "g-1",
    });
    expect(escalate[0]?.json).toMatchObject({
      verdict: "ESCALATE",
      next_step: "AWAIT_APPROVAL",
      escalation_id: "33333333-3333-4333-8333-333333333333",
      escalation_expires_at: "2026-12-17T09:00:00.000Z",
    });
    expect(escalate[1]?.json).toMatchObject({
      verdict: "ESCALATE",
      next_step: "NOTIFY_AND_STOP",
      reason: "APPROVER_NOT_CONFIGURED",
      explanation: "This rule names nobody who can approve with a passkey.",
    });
    expect(block[0]?.json).toMatchObject({ verdict: "BLOCK", next_step: "STOP" });
    expect(block[0]?.pairedItem).toEqual({ item: 3 });
  });

  it("sends an answer without a next step it knows to Block", async () => {
    const h = harness({ responses: [{ verdict: "ALLOW" }] });
    const [allow, , block] = await run(h);
    expect(allow).toHaveLength(0);
    expect(block[0]?.json).toMatchObject({ verdict: "ALLOW", next_step: "STOP" });
  });

  it("emits the authorization fields and keeps the input item and binary", async () => {
    const h = harness({
      items: [{ json: { order_id: "ord_1" }, binary: { file: { data: "", mimeType: "x" } } }],
      responses: [
        {
          ...AUTHORIZATION,
          verdict: "BLOCK",
          required_next_action: "STOP",
          reason_codes: ["AMOUNT_ABOVE_LIMIT"],
        },
      ],
    });
    const [, , block] = await run(h);

    expect(block[0]?.json).toEqual({
      verdict: "BLOCK",
      binding: true,
      next_step: "STOP",
      reason: null,
      explanation: null,
      reason_codes: ["AMOUNT_ABOVE_LIMIT"],
      authorization_id: AUTHORIZATION.authorization_id,
      escalation_id: null,
      escalation_expires_at: null,
      grant_id: null,
      decision_id: AUTHORIZATION.decision_id,
      dossier_id: AUTHORIZATION.dossier_id,
      policy_version: "refunds-v3",
      mode: "ENFORCEMENT",
      input: { order_id: "ord_1" },
    });
    expect(block[0]?.binary).toEqual({ file: { data: "", mimeType: "x" } });
  });
});

describe("Decionis node in Observe", () => {
  it("sends every item to Allow with binding false and keeps the would-be verdict", async () => {
    const h = harness({
      params: { mode: "SHADOW" },
      items: [{ json: { n: 1 } }, { json: { n: 2 } }, { json: { n: 3 } }],
      responses: [
        { ...EVALUATION, mode: "SHADOW", outcome: "APPROVE" },
        { ...EVALUATION, mode: "SHADOW", outcome: "REVIEW" },
        { ...EVALUATION, mode: "SHADOW", outcome: "REJECT", verdict: "BLOCK" },
      ],
    });
    const [allow, escalate, block] = await run(h);

    expect(escalate).toHaveLength(0);
    expect(block).toHaveLength(0);
    expect(
      allow.map((item) => [item.json.verdict, item.json.binding, item.json.next_step]),
    ).toEqual([
      ["ALLOW", false, "CONTINUE"],
      ["ESCALATE", false, "CONTINUE"],
      ["BLOCK", false, "CONTINUE"],
    ]);
    expect(requestOf(h).body.mode).toBe("SHADOW");
  });

  it("holds nothing when the request fails: the item continues on Allow with the error", async () => {
    const h = harness({
      params: { mode: "SHADOW" },
      error: { message: "Request failed", response: { status: 503 } },
    });
    const [allow, , block] = await run(h);

    expect(block).toHaveLength(0);
    expect(allow[0]?.json).toMatchObject({
      verdict: null,
      binding: false,
      next_step: "CONTINUE",
      http_status: 503,
      input: { order_id: "ord_1" },
    });
    expect(String(allow[0]?.json.error)).toContain("Decionis could not decide right now (503)");
  });
});

describe("Decionis node request", () => {
  it("in Enforce, posts plain fields to the automation adapter with the Decionis credential", async () => {
    const h = harness({
      params: {
        amount: "1200",
        currency: "usd",
        details: '{"vendor_id":"vnd_1"}',
        idempotencyKey: "bill-881",
        options: {
          resource: "bills/881",
          environment: "production",
          policy: "payables-v2",
          workflowKey: "payables",
          actorId: "ap-clerk@example.com",
        },
      },
      responses: [{ ...AUTHORIZATION, verdict: "ALLOW", required_next_action: "CONTINUE" }],
    });
    await run(h);
    const request = requestOf(h);

    expect(request.credential).toBe("decionisApi");
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://api.decionis.com/v1/automation/authorizations");
    expect(request.headers).not.toHaveProperty("Idempotency-Key");
    expect(request.body).toEqual({
      channel: "n8n",
      action_type: "ISSUE_REFUND",
      idempotency_key: "bill-881",
      resource: "bills/881",
      amount: 1200,
      currency: "USD",
      environment: "production",
      actor_reference: "ap-clerk@example.com",
      workflow_key: "payables",
      policy_version: "payables-v2",
      context: { vendor_id: "vnd_1" },
    });
  });

  it("in Enforce, falls back to the execution and item when the key is blank", async () => {
    const h = harness({
      items: [{ json: {} }, { json: {} }],
      responses: [
        { ...AUTHORIZATION, required_next_action: "CONTINUE" },
        { ...AUTHORIZATION, required_next_action: "CONTINUE" },
      ],
    });
    await run(h);
    expect(requestOf(h, 0).body.idempotency_key).toBe("exec-7-0");
    expect(requestOf(h, 1).body.idempotency_key).toBe("exec-7-1");
  });

  it("in Observe, posts to the evaluate-decision endpoint", async () => {
    const h = harness({
      params: { mode: "SHADOW" },
      responses: [{ ...EVALUATION, outcome: "APPROVE" }],
    });
    await run(h);
    const request = requestOf(h);

    expect(request.credential).toBe("decionisApi");
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://api.decionis.com/v1/protocol/evaluate-decision");
    expect(request.body).toMatchObject({
      decision_type: "ISSUE_REFUND",
      mode: "SHADOW",
      channel: "n8n",
    });
  });

  it("never sends an org_id, even when one is mapped into the details", async () => {
    const h = harness({
      params: {
        details: '{"org_id":"placeholder","order_id":"ord_1"}',
        options: { additionalContext: { org_id: "another" } },
      },
      responses: [{ ...AUTHORIZATION, required_next_action: "CONTINUE" }],
    });
    await run(h);
    const { body } = requestOf(h);

    expect(body).not.toHaveProperty("org_id");
    expect(body.context).not.toHaveProperty("org_id");
    expect(body.context).toMatchObject({ order_id: "ord_1" });
  });

  it("in Observe, sends the idempotency key per item as an Idempotency-Key header", async () => {
    const h = harness({
      params: { mode: "SHADOW", idempotencyKey: (index: number) => `exec-42-${index}` },
      items: [{ json: {} }, { json: {} }],
      responses: [
        { ...EVALUATION, outcome: "APPROVE" },
        { ...EVALUATION, outcome: "APPROVE" },
      ],
    });
    await run(h);

    expect(requestOf(h, 0).headers["Idempotency-Key"]).toBe("exec-42-0");
    expect(requestOf(h, 1).headers["Idempotency-Key"]).toBe("exec-42-1");
  });

  it("uses an overridden idempotency key as given", async () => {
    const h = harness({
      params: { idempotencyKey: "refund-evt_789" },
      responses: [{ ...AUTHORIZATION, required_next_action: "CONTINUE" }],
    });
    await run(h);
    expect(requestOf(h).body.idempotency_key).toBe("refund-evt_789");
  });
});

describe("Decionis node Additional Fields", () => {
  it("sends Amount, Currency, the Details pairs and the key from Additional Fields", async () => {
    const h = harness({
      params: {
        additionalFields: {
          amount: "2500",
          currency: "usd",
          details: {
            detail: [
              { name: "vendor", value: "Acme" },
              { name: "", value: "ignored" },
              { name: "tier", value: "gold" },
            ],
          },
          idempotencyKey: "evt-1",
        },
      },
      responses: [{ ...AUTHORIZATION, verdict: "ALLOW", required_next_action: "CONTINUE" }],
    });
    await run(h);

    expect(requestOf(h).body).toMatchObject({
      amount: 2500,
      currency: "USD",
      idempotency_key: "evt-1",
      context: { vendor: "Acme", tier: "gold" },
    });
    expect(Object.keys(requestOf(h).body.context as object)).not.toContain("");
  });

  it("keys each item by execution and item when no key is set, in Observe too", async () => {
    const h = harness({
      params: { mode: "SHADOW" },
      items: [{ json: {} }, { json: {} }],
      responses: [EVALUATION, EVALUATION],
    });
    await run(h);

    expect(requestOf(h, 0).headers["Idempotency-Key"]).toBe("exec-7-0");
    expect(requestOf(h, 1).headers["Idempotency-Key"]).toBe("exec-7-1");
  });

  it("still reads a workflow saved on 0.4, with the fields at the top level", async () => {
    const h = harness({
      params: {
        amount: "99",
        currency: "eur",
        details: '{"reason":"duplicate"}',
        idempotencyKey: "legacy-1",
      },
      responses: [{ ...AUTHORIZATION, verdict: "ALLOW", required_next_action: "CONTINUE" }],
    });
    await run(h);

    expect(requestOf(h).body).toMatchObject({
      amount: 99,
      currency: "EUR",
      idempotency_key: "legacy-1",
      context: { reason: "duplicate" },
    });
  });

  it("prefers Additional Fields over a leftover top-level value", async () => {
    const h = harness({
      params: { amount: "1", additionalFields: { amount: "2" } },
      responses: [{ ...AUTHORIZATION, verdict: "ALLOW", required_next_action: "CONTINUE" }],
    });
    await run(h);

    expect(requestOf(h).body.amount).toBe(2);
  });
});

describe("Decionis node errors in Enforce", () => {
  const cases: [number, RegExp][] = [
    [401, /did not accept the API key \(401\)/],
    [403, /not allowed to run decisions \(403\)/],
    [402, /plan does not cover this decision \(402\)/],
    [400, /could not read the request \(400\)/],
    [429, /limiting requests from this API key \(429\)/],
    [502, /could not decide right now \(502\)/],
  ];

  for (const [status, message] of cases) {
    it(`throws a NodeApiError for ${status} that says what to do`, async () => {
      const h = harness({
        error: {
          message: `Request failed with status code ${status}`,
          response: { status, data: { error: "X", message: "from Decionis" } },
        },
      });
      const failure = await run(h).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(NodeApiError);
      const apiError = failure as NodeApiError;
      expect(apiError.message).toMatch(message);
      expect(apiError.httpCode).toBe(String(status));
      expect(apiError.description).toBeTruthy();
    });
  }

  it("replaces n8n's own NodeApiError message with the mapped one", async () => {
    const thrown = new NodeApiError(NODE, { message: "Authorization failed" }, { httpCode: "401" });
    const h = harness({ error: thrown });
    const failure = (await run(h).catch((error: unknown) => error)) as NodeApiError;

    expect(failure).not.toBe(thrown);
    expect(failure.message).toMatch(/did not accept the API key/);
    expect(failure.description).toMatch(/Decionis API credential/);
  });

  it("with Continue On Fail, sends the failed item to Block, never Allow", async () => {
    const h = harness({
      continueOnFail: true,
      error: { message: "Request failed", response: { status: 401 } },
    });
    const [allow, escalate, block] = await run(h);

    expect(allow).toHaveLength(0);
    expect(escalate).toHaveLength(0);
    expect(block[0]?.json).toMatchObject({
      verdict: null,
      binding: true,
      next_step: "STOP",
      http_status: 401,
      input: { order_id: "ord_1" },
    });
    expect(String(block[0]?.json.error)).toMatch(/did not accept the API key/);
  });

  it("refuses a non-numeric amount before calling Decionis", async () => {
    const h = harness({ params: { amount: "lots" } });
    await expect(run(h)).rejects.toThrow('Amount must be a number, received "lots".');
    expect(h.http).not.toHaveBeenCalled();
  });
});

describe("Decionis node Claim Grant", () => {
  const ESCALATION = "33333333-3333-4333-8333-333333333333";
  const CLAIMED = {
    claimed: true,
    should_execute: true,
    required_next_action: "RUN_AND_RECORD",
    escalation_id: ESCALATION,
    authorization_id: "auth-1",
    grant_id: "grant-1",
    action: { action_type: "PAY_INVOICE", resource: "bills/881", amount: 1200, currency: "USD" },
    claim_token: "c".repeat(43),
    claim_expires_at: "2026-12-16T09:05:00.000Z",
    execution_token: "eyJ.exec",
  };

  it("claims the grant on one output with the approved action", async () => {
    const h = harness({
      params: { operation: "claimGrant", escalationId: ESCALATION },
      responses: [CLAIMED],
    });
    const outputs = await run(h);

    expect(outputs).toHaveLength(1);
    expect(outputs[0]?.[0]?.json).toEqual(CLAIMED);
    expect(outputs[0]?.[0]?.pairedItem).toEqual({ item: 0 });
    expect(requestOf(h)).toMatchObject({
      method: "POST",
      url: `https://api.decionis.com/v1/automation/authorizations/${ESCALATION}/claims`,
      body: {},
    });
  });

  it("throws on a refused claim, saying nothing may run", async () => {
    const h = harness({
      params: { operation: "claimGrant", escalationId: ESCALATION },
      error: {
        message: "Request failed with status code 409",
        response: { status: 409, data: { claimed: false, reason: "ALREADY_CLAIMED" } },
      },
    });
    const failure = (await run(h).catch((error: unknown) => error)) as NodeApiError;

    expect(failure).toBeInstanceOf(NodeApiError);
    expect(failure.message).toBe("Nothing may run: ALREADY_CLAIMED");
    expect(failure.httpCode).toBe("409");
    expect(failure.description).toMatch(/already claimed/);
  });

  it("with Continue On Fail, marks a refused claim so it can't pass as claimed", async () => {
    const h = harness({
      continueOnFail: true,
      params: { operation: "claimGrant", escalationId: ESCALATION },
      error: { response: { status: 409, data: { reason: "GRANT_EXPIRED" } } },
    });
    const [output] = await run(h);

    expect(output?.[0]?.json).toEqual({
      claimed: false,
      should_execute: false,
      error: "Nothing may run: GRANT_EXPIRED",
      reason: "GRANT_EXPIRED",
      http_status: 409,
    });
  });

  it("refuses a blank Escalation ID before calling Decionis", async () => {
    const h = harness({ params: { operation: "claimGrant", escalationId: "" } });
    await expect(run(h)).rejects.toThrow(/Escalation ID is required/);
    expect(h.http).not.toHaveBeenCalled();
  });
});

describe("Decionis node Record Result", () => {
  const ESCALATION = "33333333-3333-4333-8333-333333333333";
  const params = {
    operation: "recordResult",
    recordEscalationId: ESCALATION,
    executionToken: "eyJ.exec",
    claimToken: "c".repeat(43),
    outcome: "COMMITTED",
    recordOptions: { reference: "pay_42" },
  };

  it("references this execution when no Reference is set", async () => {
    const h = harness({
      params: { ...params, recordOptions: {} },
      responses: [{ recorded: true, outcome: "COMMITTED", reason_codes: [] }],
    });
    await run(h);

    expect(requestOf(h).body.reference).toBe("exec-7");
  });

  it("records the outcome on one output", async () => {
    const recorded = {
      recorded: true,
      escalation_id: ESCALATION,
      outcome: "COMMITTED",
      reason_codes: [],
    };
    const h = harness({ params, responses: [recorded] });
    const outputs = await run(h);

    expect(outputs).toHaveLength(1);
    expect(outputs[0]?.[0]?.json).toEqual(recorded);
    expect(requestOf(h)).toMatchObject({
      url: `https://api.decionis.com/v1/automation/authorizations/${ESCALATION}/receipts`,
      body: {
        execution_token: "eyJ.exec",
        claim_token: "c".repeat(43),
        outcome: "COMMITTED",
        reference: "pay_42",
      },
    });
  });

  it("sends FAILED from the protected step's error output", async () => {
    const h = harness({
      params: { ...params, outcome: "FAILED" },
      responses: [{ recorded: true, escalation_id: ESCALATION, outcome: "FAILED" }],
    });
    await run(h);
    expect(requestOf(h).body.outcome).toBe("FAILED");
  });

  it("fails loudly when Decionis did not record it", async () => {
    const h = harness({
      params,
      responses: [{ recorded: false, reason_codes: ["CLAIM_LEASE_EXPIRED"] }],
    });
    await expect(run(h)).rejects.toThrow("Decionis did not record the result: CLAIM_LEASE_EXPIRED");
  });
});
