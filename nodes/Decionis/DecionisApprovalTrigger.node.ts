import type {
  IDataObject,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  IPollFunctions,
  JsonObject,
} from "n8n-workflow";
import { NodeApiError, NodeConnectionTypes } from "n8n-workflow";

import { ApiErrorMapping } from "./ApiErrorMapping";
import { ApprovalPolling } from "./ApprovalPolling";

/**
 * Starts a workflow when an approval this API key asked for is settled.
 *
 * It polls GET /v1/automation/approvals, so n8n needs no public webhook URL.
 * Connect Decionis › Claim Grant next, then the protected step, then
 * Decionis › Record Result.
 */
export class DecionisApprovalTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Decionis Approval Trigger",
    name: "decionisApprovalTrigger",
    icon: { light: "file:decionis.svg", dark: "file:decionis.dark.svg" },
    group: ["trigger"],
    version: 1,
    subtitle: '={{$parameter["outcomes"] === "ALL" ? "All outcomes" : "Approved"}}',
    description: "Starts the workflow when an approval Decionis asked for is approved or settled",
    defaults: {
      name: "Decionis Approval Trigger",
    },
    polling: true,
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    credentials: [
      {
        name: "decionisApi",
        required: true,
      },
    ],
    properties: [
      {
        displayName:
          "Reports approvals asked for by a Decionis node in Enforce that uses this same credential. Next, add Decionis › Claim Grant, then the step to run, then Decionis › Record Result.",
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

  async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
    const credentials = await this.getCredentials("decionisApi");
    const filter = ApprovalPolling.filter(this.getNodeParameter("outcomes", "APPROVED"));
    const state = this.getWorkflowStaticData("node");

    let response: unknown;
    try {
      response = await this.helpers.httpRequestWithAuthentication.call(this, "decionisApi", {
        method: "GET",
        url: ApprovalPolling.url(credentials.baseUrl),
        json: true,
      });
    } catch (error) {
      const failure = ApiErrorMapping.describe(error);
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

    const result = ApprovalPolling.next(response, state, {
      filter,
      manual: this.getMode() === "manual",
    });
    if (result.seen !== null) state.seen = result.seen;
    if (result.emit.length === 0) return null;
    return [this.helpers.returnJsonArray(result.emit as unknown as IDataObject[])];
  }
}
