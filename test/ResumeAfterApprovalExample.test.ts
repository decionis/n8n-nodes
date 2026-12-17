import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface WorkflowNode {
  name: string;
  type: string;
  typeVersion: number;
  onError?: string;
  parameters: Record<string, unknown>;
}

const workflow = JSON.parse(
  readFileSync(join(__dirname, "..", "examples", "resume-after-approval.json"), "utf8"),
) as {
  name: string;
  nodes: WorkflowNode[];
  connections: Record<string, { main: { node: string }[][] }>;
};

const node = (name: string) => workflow.nodes.find((entry) => entry.name === name);
const next = (name: string) =>
  (workflow.connections[name]?.main ?? []).map((output) => output.map((link) => link.node));

describe("Resume after approval example", () => {
  it("starts from approved outcomes and claims the grant first", () => {
    expect(node("Decionis Approval Trigger")).toMatchObject({
      type: "n8n-nodes-decionis.decionisApprovalTrigger",
      parameters: { outcomes: "APPROVED" },
    });
    expect(next("Decionis Approval Trigger")).toEqual([["Claim Grant"]]);
    expect(node("Claim Grant")).toMatchObject({
      type: "n8n-nodes-decionis.decionis",
      typeVersion: 2,
      parameters: { operation: "claimGrant", escalationId: "={{ $json.escalation_id }}" },
    });
    // A failed claim stops the workflow: Claim Grant has no error output.
    expect(node("Claim Grant")?.onError).toBeUndefined();
    expect(next("Claim Grant")).toEqual([["Run The Approved Step"]]);
  });

  it("records COMMITTED on success and FAILED from the step's error output", () => {
    expect(node("Run The Approved Step")?.onError).toBe("continueErrorOutput");
    expect(next("Run The Approved Step")).toEqual([["Record Committed"], ["Record Failed"]]);
    expect(node("Record Committed")?.parameters).toMatchObject({
      operation: "recordResult",
      outcome: "COMMITTED",
      claimToken: "={{ $('Claim Grant').item.json.claim_token }}",
      recordOptions: { reference: "={{ $execution.id }}" },
    });
    expect(node("Record Failed")?.parameters).toMatchObject({
      operation: "recordResult",
      outcome: "FAILED",
    });
  });

  it("maps the protected step from the approved action, never the original record", () => {
    expect(String(node("Run The Approved Step")?.parameters.jsonBody)).toContain("$json.action");
  });
});
