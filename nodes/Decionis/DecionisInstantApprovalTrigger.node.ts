import type {
  IDataObject,
  IHookFunctions,
  INodeType,
  INodeTypeDescription,
  IWebhookFunctions,
  IWebhookResponseData,
  JsonObject,
} from "n8n-workflow";
import { NodeApiError, NodeConnectionTypes } from "n8n-workflow";

import { ApprovalPolling } from "./ApprovalPolling";
import { ApprovalWebhook } from "./ApprovalWebhook";

/**
 * Starts a workflow the moment an approval this API key asked for is settled.
 *
 * Decionis delivers to known platform hosts only, so this needs n8n Cloud. On
 * self-hosted n8n, use the Decionis Approval Trigger, which polls every minute.
 * Connect Decionis › Claim Grant next, then the protected step, then
 * Decionis › Record Result.
 */
export class DecionisInstantApprovalTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Decionis Instant Approval Trigger",
    name: "decionisInstantApprovalTrigger",
    icon: { light: "file:decionis.svg", dark: "file:decionis.dark.svg" },
    group: ["trigger"],
    version: 1,
    subtitle: '={{$parameter["outcomes"] === "ALL" ? "All outcomes" : "Approved"}}',
    description:
      "Starts the workflow as soon as an approval Decionis asked for is approved or settled (n8n Cloud)",
    defaults: {
      name: "Decionis Instant Approval Trigger",
    },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    credentials: [
      {
        name: "decionisApi",
        required: true,
      },
    ],
    webhooks: [
      {
        name: "default",
        httpMethod: "POST",
        responseMode: "onReceived",
        path: "webhook",
      },
    ],
    properties: [
      {
        displayName:
          "Needs n8n Cloud. On self-hosted n8n, use Decionis Approval Trigger instead. Reports approvals asked for by a Decionis node in Enforce that uses this same credential. Next, add Decionis › Claim Grant, then the step to run, then Decionis › Record Result.",
        name: "notice",
        type: "notice",
        default: "",
      },
      {
        displayName: "Outcome",
        name: "outcomes",
        type: "options",
        noDataExpression: true,
        options: [
          {
            name: "Approved",
            value: "APPROVED",
            description: "Only approvals a person approved. Claim Grant runs next.",
          },
          {
            name: "All Outcomes",
            value: "ALL",
            description:
              "Also refusals and approvals that lapsed: REJECTED, BLOCKED, EXPIRED, GRANT_EXPIRED, CANCELLED and FAILED",
          },
        ],
        default: "APPROVED",
        required: true,
      },
    ],
  };

  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions): Promise<boolean> {
        const state = this.getWorkflowStaticData("node");
        const id = typeof state.subscriptionId === "string" ? state.subscriptionId : null;
        if (id === null) return false;
        const credentials = await this.getCredentials("decionisApi");
        try {
          await this.helpers.httpRequestWithAuthentication.call(this, "decionisApi", {
            method: "GET",
            url: ApprovalWebhook.subscriptionUrl(credentials.baseUrl, id),
            json: true,
          });
          return true;
        } catch (error) {
          if (ApprovalWebhook.isGone(error)) {
            delete state.subscriptionId;
            return false;
          }
          throw new NodeApiError(this.getNode(), error as JsonObject);
        }
      },

      async create(this: IHookFunctions): Promise<boolean> {
        const webhookUrl = this.getNodeWebhookUrl("default");
        if (!webhookUrl) return false;
        const credentials = await this.getCredentials("decionisApi");
        let response: unknown;
        try {
          response = await this.helpers.httpRequestWithAuthentication.call(this, "decionisApi", {
            method: "POST",
            url: ApprovalWebhook.registerUrl(credentials.baseUrl),
            headers: { "Content-Type": "application/json" },
            body: ApprovalWebhook.registerBody(webhookUrl),
            json: true,
          });
        } catch (error) {
          const failure = ApprovalWebhook.registrationFailure(error);
          const errorResponse: JsonObject = {
            message: failure.message,
            description: failure.description,
            ...(failure.status !== null ? { httpCode: String(failure.status) } : {}),
          };
          throw new NodeApiError(this.getNode(), errorResponse, {
            message: failure.message,
            description: failure.description,
            ...(failure.status !== null ? { httpCode: String(failure.status) } : {}),
          });
        }
        const id = ApprovalWebhook.subscriptionId(response);
        if (id === null) return false;
        this.getWorkflowStaticData("node").subscriptionId = id;
        return true;
      },

      async delete(this: IHookFunctions): Promise<boolean> {
        const state = this.getWorkflowStaticData("node");
        const id = typeof state.subscriptionId === "string" ? state.subscriptionId : null;
        if (id === null) return true;
        const credentials = await this.getCredentials("decionisApi");
        try {
          await this.helpers.httpRequestWithAuthentication.call(this, "decionisApi", {
            method: "DELETE",
            url: ApprovalWebhook.subscriptionUrl(credentials.baseUrl, id),
            json: true,
          });
        } catch (error) {
          if (!ApprovalWebhook.isGone(error)) return false;
        }
        delete state.subscriptionId;
        return true;
      },
    },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const filter = ApprovalPolling.filter(this.getNodeParameter("outcomes", "APPROVED"));
    const item = ApprovalWebhook.emit(this.getBodyData(), filter);
    // Filtered out or unreadable: answer 200 (responseMode onReceived) and start nothing.
    if (item === null) return {};
    return {
      workflowData: [this.helpers.returnJsonArray([item as unknown as IDataObject])],
    };
  }
}
