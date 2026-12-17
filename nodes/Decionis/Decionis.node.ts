import type {
  IDataObject,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  JsonObject,
} from "n8n-workflow";
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from "n8n-workflow";

import { ApiErrorMapping } from "./ApiErrorMapping";
import { AuthorizationRequest } from "./AuthorizationRequest";
import { AuthorizationRouting } from "./AuthorizationRouting";
import { EvaluateInputError, EvaluateRequest, type EvaluateMode } from "./EvaluateRequest";
import { GrantRequest, type GrantRefusal } from "./GrantRequest";
import { VerdictRouting, type RoutedItem } from "./VerdictRouting";

/** The operations that answer on one output instead of Allow, Escalate and Block. */
const SINGLE_OUTPUT_OPERATIONS = ["claimGrant", "recordResult"] as const;

/**
 * Evaluate has three outputs; Claim Grant and Record Result have one. A
 * workflow saved without an operation is Evaluate, so it keeps three.
 */
const OUTPUTS =
  '={{["claimGrant","recordResult"].includes($parameter["operation"]) ? [{"type":"main"}] : [{"type":"main","displayName":"Allow"},{"type":"main","displayName":"Escalate"},{"type":"main","displayName":"Block"}]}}' as const;

const EVALUATE = { show: { operation: ["evaluate"] } };
const CLAIM = { show: { operation: ["claimGrant"] } };
const RECORD = { show: { operation: ["recordResult"] } };

/**
 * Decionis decides whether a workflow step may run before it runs.
 *
 * Evaluate routes each item on the answer: Allow, Escalate or Block. Enforce
 * asks POST /v1/automation/authorizations, which can ask a workspace approver
 * with a passkey; Observe asks POST /v1/protocol/evaluate-decision and sends
 * every item on to Allow with the would-be verdict beside it.
 *
 * Claim Grant and Record Result finish an approved step: a workflow started
 * by the Decionis Approval Trigger claims the single-use grant, runs the step
 * once, and records whether it took effect.
 */
export class Decionis implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Decionis",
    name: "decionis",
    icon: { light: "file:decionis.svg", dark: "file:decionis.dark.svg" },
    usableAsTool: true,
    group: ["transform"],
    version: 2,
    subtitle:
      '={{$parameter["operation"] === "claimGrant" ? "Claim Grant" : $parameter["operation"] === "recordResult" ? "Record Result" : $parameter["mode"] === "SHADOW" ? "Observe" : "Enforce"}}',
    description: "Ask Decionis before a step runs, then route the item on the verdict",
    defaults: {
      name: "Decionis",
    },
    inputs: [NodeConnectionTypes.Main],
    outputs: OUTPUTS,
    credentials: [
      {
        name: "decionisApi",
        required: true,
      },
    ],
    properties: [
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        options: [
          {
            name: "Evaluate",
            value: "evaluate",
            description: "Ask Decionis whether the next step may run, and route the item",
            action: "Evaluate an action",
          },
          {
            name: "Claim Grant",
            value: "claimGrant",
            description:
              "Claim an approved step's single-use grant and get the action the approver saw",
            action: "Claim an approved grant",
          },
          {
            name: "Record Result",
            value: "recordResult",
            description: "Record whether the approved step took effect",
            action: "Record the result of an approved step",
          },
        ],
        default: "evaluate",
      },
      {
        displayName:
          "Connect the step you want to protect to the Allow output. Escalate holds the item for a person to approve, and Block stops it.",
        name: "notice",
        type: "notice",
        default: "",
        displayOptions: EVALUATE,
      },
      {
        displayName: "Mode",
        name: "mode",
        displayOptions: EVALUATE,
        type: "options",
        noDataExpression: true,
        options: [
          {
            name: "Enforce (Intercept)",
            value: "ENFORCEMENT",
            description:
              "The verdict is binding. Each item leaves on the output that matches its verdict. When a person must approve, Decionis asks a workspace approver, and the Decionis Approval Trigger reports the outcome.",
          },
          {
            name: "Observe (Shadow)",
            value: "SHADOW",
            description:
              "Record the verdict and continue: every item leaves on Allow. The verdict is recorded with binding set to false, so you can see what Enforce would do.",
          },
        ],
        default: "ENFORCEMENT",
      },
      {
        displayName: "Action",
        name: "decisionType",
        displayOptions: EVALUATE,
        type: "string",
        required: true,
        default: "",
        placeholder: "ISSUE_REFUND",
        description:
          "A stable name for what the next step does, such as ISSUE_REFUND or APPROVE_INVOICE. Your policies match on it.",
      },
      {
        displayName: "Additional Fields",
        name: "additionalFields",
        displayOptions: EVALUATE,
        type: "collection",
        placeholder: "Add Field",
        default: {},
        options: [
          {
            displayName: "Amount",
            name: "amount",
            type: "string",
            default: "",
            placeholder: "129.99",
            description: "The amount the step moves or commits, for policies with amount limits",
          },
          {
            displayName: "Currency",
            name: "currency",
            type: "string",
            default: "",
            placeholder: "USD",
            description: "The ISO 4217 currency code of the amount",
          },
          {
            displayName: "Details",
            name: "details",
            type: "fixedCollection",
            typeOptions: { multipleValues: true },
            placeholder: "Add Detail",
            default: {},
            description:
              "The facts your policies read, such as the customer, the order or the reason. Map each value from an earlier step.",
            options: [
              {
                displayName: "Detail",
                name: "detail",
                values: [
                  {
                    displayName: "Name",
                    name: "name",
                    type: "string",
                    default: "",
                    placeholder: "customer_tier",
                    description: "The name your policies use for this fact",
                  },
                  {
                    displayName: "Value",
                    name: "value",
                    type: "string",
                    default: "",
                    description: "The fact itself, usually mapped from an earlier step",
                  },
                ],
              },
            ],
          },
          {
            displayName: "Idempotency Key",
            name: "idempotencyKey",
            type: "string",
            default: "",
            placeholder: "{{ $json.event_id }}",
            description:
              "Decionis returns the same decision for a repeated key, so a retry never decides twice. Defaults to this execution and item; map your own event or transaction ID to make it stable across runs.",
          },
        ],
      },
      {
        displayName: "Options",
        name: "options",
        displayOptions: EVALUATE,
        type: "collection",
        placeholder: "Add option",
        default: {},
        options: [
          {
            displayName: "Actor ID",
            name: "actorId",
            type: "string",
            default: "n8n-workflow",
            description:
              "Who or what is taking the action: a user, a service, an agent or this workflow",
          },
          {
            displayName: "Actor Type",
            name: "actorType",
            type: "string",
            default: "AUTOMATION",
            description: "The kind of actor, such as AUTOMATION, AGENT or USER",
          },
          {
            displayName: "Additional Context (JSON)",
            name: "additionalContext",
            type: "json",
            default: "{}",
            description:
              "A whole JSON object of facts at once, such as the incoming item, merged over Details. Use Details for individual facts.",
          },
          {
            displayName: "Affected Resource",
            name: "resource",
            type: "string",
            default: "",
            description: "The record or system the step changes, such as orders/1042",
          },
          {
            displayName: "Environment",
            name: "environment",
            type: "string",
            default: "",
            placeholder: "production",
            description:
              "Where the step runs, for policies that treat environments differently. Enforce only.",
          },
          {
            displayName: "Policy",
            name: "policy",
            type: "string",
            default: "",
            description:
              "Decide with this policy instead of the workspace's active one: a policy name, or the ID of one exact version",
          },
          {
            displayName: "Workflow Key",
            name: "workflowKey",
            type: "string",
            default: "",
            description:
              "The Decionis workflow this step belongs to, when your workspace uses them",
          },
        ],
      },
      {
        displayName:
          "Put this right before the step Decionis protects. If Claim Grant fails, that step must not run, so keep On Error at Stop Workflow or use the error output.",
        name: "claimNotice",
        type: "notice",
        default: "",
        displayOptions: CLAIM,
      },
      {
        displayName: "Escalation ID",
        name: "escalationId",
        type: "string",
        required: true,
        default: "={{ $json.escalation_id }}",
        description: "From the Decionis Approval Trigger",
        displayOptions: CLAIM,
      },
      {
        displayName:
          "Put this right after the protected step, with Outcome Committed, and on that step's error output with Outcome Failed. An unrecorded claim holds later approvals for the same resource.",
        name: "recordNotice",
        type: "notice",
        default: "",
        displayOptions: RECORD,
      },
      {
        displayName: "Escalation ID",
        name: "recordEscalationId",
        type: "string",
        required: true,
        default: "",
        placeholder: "{{ $('Claim Grant').item.json.escalation_id }}",
        description: "From Claim Grant",
        displayOptions: RECORD,
      },
      {
        displayName: "Execution Token",
        name: "executionToken",
        type: "string",
        typeOptions: { password: true },
        required: true,
        default: "",
        placeholder: "{{ $('Claim Grant').item.json.execution_token }}",
        description: "From Claim Grant. It is already spent and can't be claimed again.",
        displayOptions: RECORD,
      },
      {
        displayName: "Claim Token",
        name: "claimToken",
        type: "string",
        typeOptions: { password: true },
        required: true,
        default: "",
        placeholder: "{{ $('Claim Grant').item.json.claim_token }}",
        description: "From Claim Grant",
        displayOptions: RECORD,
      },
      {
        displayName: "Outcome",
        name: "outcome",
        type: "options",
        options: [
          {
            name: "Committed: The Step Took Effect",
            value: "COMMITTED",
          },
          {
            name: "Failed: The Step Did Not Take Effect",
            value: "FAILED",
          },
        ],
        default: "COMMITTED",
        required: true,
        displayOptions: RECORD,
      },
      {
        displayName: "Options",
        name: "recordOptions",
        type: "collection",
        placeholder: "Add Option",
        default: {},
        displayOptions: RECORD,
        options: [
          {
            displayName: "Reference",
            name: "reference",
            type: "string",
            default: "",
            placeholder: "{{ $json.payment_id }}",
            description:
              "The record the protected step created or changed, such as a payment or ticket ID. Defaults to this execution.",
          },
        ],
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const operation = String(this.getNodeParameter("operation", 0, "evaluate"));
    if ((SINGLE_OUTPUT_OPERATIONS as readonly string[]).includes(operation)) {
      return [await Decionis.grantStep.call(this, operation)];
    }
    return Decionis.evaluate.call(this);
  }

  private static async evaluate(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const outputs: INodeExecutionData[][] = [[], [], []];
    const emit = (routed: RoutedItem, itemIndex: number) => {
      const item = items[itemIndex];
      outputs[routed.output].push({
        json: routed.json as IDataObject,
        ...(item?.binary ? { binary: item.binary } : {}),
        pairedItem: { item: itemIndex },
      });
    };

    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      const input = items[itemIndex]?.json ?? {};
      const mode: EvaluateMode = EvaluateRequest.mode(
        this.getNodeParameter("mode", itemIndex, "ENFORCEMENT"),
      );

      let request;
      try {
        const credentials = await this.getCredentials("decionisApi", itemIndex);
        const options = this.getNodeParameter("options", itemIndex, {}) as IDataObject;
        const additional = this.getNodeParameter("additionalFields", itemIndex, {}) as IDataObject;
        const fields = {
          decisionType: this.getNodeParameter("decisionType", itemIndex),
          mode,
          amount: Decionis.field.call(this, additional, "amount", itemIndex),
          currency: Decionis.field.call(this, additional, "currency", itemIndex),
          details:
            additional.details !== undefined
              ? EvaluateRequest.pairs(additional.details)
              : this.getNodeParameter("details", itemIndex, {}),
          idempotencyKey:
            Decionis.field.call(this, additional, "idempotencyKey", itemIndex) ||
            `${this.getExecutionId()}-${itemIndex}`,
          additionalContext: options.additionalContext,
          actorId: options.actorId,
          actorType: options.actorType,
          resource: options.resource,
          workflowKey: options.workflowKey,
          policy: options.policy,
        };
        // Enforce goes through the automation adapter, which can ask a person;
        // Observe only records what Enforce would do.
        request =
          mode === "ENFORCEMENT"
            ? AuthorizationRequest.build(credentials.baseUrl, {
                ...fields,
                environment: options.environment,
                fallbackIdempotencyKey: `${this.getExecutionId()}-${itemIndex}`,
              })
            : EvaluateRequest.build(credentials.baseUrl, fields);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (this.continueOnFail()) {
          emit(VerdictRouting.failed(mode, input, { message, status: null }), itemIndex);
          continue;
        }
        if (error instanceof EvaluateInputError) {
          throw new NodeOperationError(this.getNode(), message, { itemIndex });
        }
        throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
      }

      let response: unknown;
      try {
        response = await this.helpers.httpRequestWithAuthentication.call(this, "decionisApi", {
          method: "POST",
          url: request.url,
          headers: request.headers,
          body: request.body as IDataObject,
          json: true,
        });
      } catch (error) {
        const failure = ApiErrorMapping.describe(error);
        // Observe never holds the workflow, a failed request included: the
        // item continues on Allow and the error travels with it.
        if (mode === "SHADOW" || this.continueOnFail()) {
          emit(
            VerdictRouting.failed(mode, input, {
              message: `${failure.message}. ${failure.description}`,
              status: failure.status,
            }),
            itemIndex,
          );
          continue;
        }
        throw Decionis.apiError(this, failure, itemIndex);
      }

      emit(
        mode === "ENFORCEMENT"
          ? AuthorizationRouting.route(response, input)
          : VerdictRouting.route(response, mode, input),
        itemIndex,
      );
    }

    // An AI Agent reads only a tool's first output, so as a tool every item
    // goes there, in input order, carrying its verdict, next step and reason.
    // Otherwise a blocked or escalated call would reach the agent as nothing.
    if (Decionis.runningAsTool(this)) {
      return [outputs.flat().sort((a, b) => Decionis.itemIndex(a) - Decionis.itemIndex(b))];
    }
    return outputs;
  }

  /**
   * A field from its collection. Before 0.5.0 Amount, Currency, Idempotency
   * Key and Reference were top-level parameters; a workflow saved then still
   * carries them there, so they are read when the collection doesn't set the
   * field.
   */
  static field(
    this: IExecuteFunctions,
    collection: IDataObject,
    name: string,
    itemIndex: number,
  ): string {
    const value = collection[name] ?? this.getNodeParameter(name, itemIndex, "");
    return value === undefined || value === null ? "" : String(value).trim();
  }

  /**
   * True when an AI Agent runs this node as a tool. n8n 1.9x and later say so
   * through isToolExecution(); earlier versions run the node's tool copy,
   * whose type name ends in "Tool".
   */
  static runningAsTool(context: IExecuteFunctions): boolean {
    const probe = (context as { isToolExecution?: () => boolean }).isToolExecution;
    if (typeof probe === "function" && probe.call(context)) return true;
    return context.getNode().type.endsWith("Tool");
  }

  private static itemIndex(item: INodeExecutionData): number {
    const paired = item.pairedItem;
    return typeof paired === "object" && paired !== null && !Array.isArray(paired)
      ? paired.item
      : 0;
  }

  /** Claim Grant or Record Result, one request per item, on one output. */
  private static async grantStep(
    this: IExecuteFunctions,
    operation: string,
  ): Promise<INodeExecutionData[]> {
    const items = this.getInputData();
    const output: INodeExecutionData[] = [];
    const claiming = operation === "claimGrant";

    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      const paired = { item: itemIndex };
      let request;
      try {
        const credentials = await this.getCredentials("decionisApi", itemIndex);
        request = claiming
          ? GrantRequest.claim(
              credentials.baseUrl,
              this.getNodeParameter("escalationId", itemIndex, ""),
            )
          : GrantRequest.record(credentials.baseUrl, {
              escalationId: this.getNodeParameter("recordEscalationId", itemIndex, ""),
              executionToken: this.getNodeParameter("executionToken", itemIndex, ""),
              claimToken: this.getNodeParameter("claimToken", itemIndex, ""),
              outcome: this.getNodeParameter("outcome", itemIndex, "COMMITTED"),
              reference:
                Decionis.field.call(
                  this,
                  this.getNodeParameter("recordOptions", itemIndex, {}) as IDataObject,
                  "reference",
                  itemIndex,
                ) || this.getExecutionId(),
            });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (this.continueOnFail()) {
          output.push({
            json: claiming
              ? { claimed: false, should_execute: false, error: message }
              : { recorded: false, error: message },
            pairedItem: paired,
          });
          continue;
        }
        if (error instanceof EvaluateInputError) {
          throw new NodeOperationError(this.getNode(), message, { itemIndex });
        }
        throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
      }

      let response: unknown;
      try {
        response = await this.helpers.httpRequestWithAuthentication.call(this, "decionisApi", {
          method: "POST",
          url: request.url,
          headers: request.headers,
          body: request.body as IDataObject,
          json: true,
        });
      } catch (error) {
        const refusal = claiming
          ? GrantRequest.claimRefusal(error)
          : GrantRequest.recordRefusal(error);
        // A refused claim never continues as if it were claimed: with the
        // error output on, n8n sends this item there because it carries `error`.
        if (this.continueOnFail()) {
          output.push({
            json: {
              ...(claiming ? { claimed: false, should_execute: false } : { recorded: false }),
              error: refusal.message,
              reason: refusal.reason,
              http_status: refusal.status,
            },
            pairedItem: paired,
          });
          continue;
        }
        throw Decionis.refusalError(this, refusal, itemIndex);
      }

      const body = (response && typeof response === "object" ? response : {}) as IDataObject;
      if (!claiming && body.recorded !== true) {
        const codes = Array.isArray(body.reason_codes) ? body.reason_codes.join(", ") : "";
        const message = `Decionis did not record the result${codes ? `: ${codes}` : ""}`;
        if (this.continueOnFail()) {
          output.push({ json: { ...body, error: message }, pairedItem: paired });
          continue;
        }
        throw new NodeOperationError(this.getNode(), message, {
          itemIndex,
          description:
            "Check that Escalation ID, Execution Token and Claim Token all come from the same Claim Grant, and record within five minutes of the claim.",
        });
      }
      output.push({ json: body, pairedItem: paired });
    }

    return output;
  }

  private static apiError(
    context: IExecuteFunctions,
    failure: ReturnType<typeof ApiErrorMapping.describe>,
    itemIndex: number,
  ): NodeApiError {
    // A fresh error object: NodeApiError hands back an existing NodeApiError
    // unchanged, which would drop the message below.
    const errorResponse: JsonObject = {
      message: failure.message,
      description: failure.description,
      ...(failure.status !== null ? { httpCode: String(failure.status) } : {}),
      ...(failure.apiMessage ? { apiMessage: failure.apiMessage } : {}),
    };
    return new NodeApiError(context.getNode(), errorResponse, {
      message: failure.message,
      description: failure.description,
      ...(failure.status !== null ? { httpCode: String(failure.status) } : {}),
      itemIndex,
    });
  }

  private static refusalError(
    context: IExecuteFunctions,
    refusal: GrantRefusal,
    itemIndex: number,
  ): NodeApiError {
    const errorResponse: JsonObject = {
      message: refusal.message,
      description: refusal.description,
      ...(refusal.status !== null ? { httpCode: String(refusal.status) } : {}),
      ...(refusal.reason ? { reason: refusal.reason } : {}),
    };
    return new NodeApiError(context.getNode(), errorResponse, {
      message: refusal.message,
      description: refusal.description,
      ...(refusal.status !== null ? { httpCode: String(refusal.status) } : {}),
      itemIndex,
    });
  }
}
