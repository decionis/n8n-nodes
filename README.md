# n8n-nodes-decionis

The Decionis node for n8n. Place it before a step that changes something. Decionis decides whether that step may run, and the node routes each item on the verdict:

| Output   | Verdict  | `next_step`      | What to connect                                                    |
| -------- | -------- | ---------------- | ------------------------------------------------------------------ |
| Allow    | ALLOW    | `CONTINUE`       | The step you are protecting.                                       |
| Escalate | ESCALATE | `AWAIT_APPROVAL` | A notification. The approval resumes in a second workflow (below). |
| Block    | BLOCK    | `STOP`           | A log, an alert, or nothing.                                       |

Every decision is recorded in a signed Decision Dossier.

The package has three nodes:

- **Decionis**, with three operations: **Evaluate** (the default), **Claim Grant** and **Record Result**.
- **Decionis Approval Trigger**, which starts a workflow when an approval is settled. It polls, so it works on any n8n.
- **Decionis Instant Approval Trigger**, which starts it the moment an approval is settled. It needs n8n Cloud.

Version 0.4.0 needs the Decionis automation API (`/v1/automation/*`, including `/v1/automation/webhooks`).

## Install

In self-hosted n8n, open **Settings › Community nodes**, choose **Install**, and enter `n8n-nodes-decionis`. On n8n Cloud, use the [HTTP Request recipe](https://decionis.com/docs/automation-connectors#n8n) while verification is pending.

## Credential

Create a **Decionis API** credential:

- **API Key**: an organization API key from your Decionis workspace. The key names the workspace, so you don't add a workspace ID.
- **Base URL**: leave it as `https://api.decionis.com` unless you run Decionis yourself.

Saving the credential checks the key.

## Mode

- **Enforce (Intercept).** The verdict is binding, and this is the default. Each item leaves on the output that matches its `next_step`:
  - `CONTINUE` → Allow.
  - `AWAIT_APPROVAL` → Escalate. A workspace approver was asked to approve with a passkey; the item carries `escalation_id` and `escalation_expires_at`.
  - `NOTIFY_AND_STOP` → Escalate. It needs a person, but nobody can be asked. `reason` says why: `APPROVER_NOT_CONFIGURED` (the policy names nobody who can approve with a passkey) or `APPROVER_REQUIRES_LINKED_ACCOUNT` (create the API key while signed in to Decionis as a workspace member).
  - `STOP`, or an answer Decionis didn't finish → Block.
- **Observe (Shadow).** Record the verdict and continue: every item leaves on Allow with `binding: false`, and `verdict` holds what Enforce would have done. If Decionis can't be reached, the item still continues on Allow, with the reason in `error`. Use Observe to watch a policy on real traffic before you enforce it.

## Fields

- **Action**: a stable name for what the next step does, such as `ISSUE_REFUND`. Your policies match on it.
- **Additional Fields**, all optional:
  - **Amount** and **Currency**: for policies with amount limits.
  - **Details**: the facts your policies read, as name and value pairs mapped from earlier steps.
  - **Idempotency Key**: defaults to this execution and item. Decionis returns the same decision for a repeated key, so a retry never decides twice. Map your own event or transaction ID to keep the key stable across runs.
- **Options**: Actor ID, Actor Type, Additional Context (a whole JSON object, merged over Details), Affected Resource, Environment, Policy and Workflow Key. In Enforce, Affected Resource names what the approver sees and what Claim Grant returns; Actor Type is used in Observe only.

### Upgrading from 0.4

In 0.5.0, Amount, Currency, Details and Idempotency Key moved under **Additional Fields**, and Record Result's Reference moved under its **Options**. A workflow saved on 0.4 keeps working: the node still reads the old values. When you next edit and save the node, n8n drops the old values, so add them again first: Amount, Currency and Idempotency Key under Additional Fields, and a Details JSON object unchanged under Options › Additional Context.

## Output

In Enforce, each item carries `verdict`, `binding`, `next_step`, `reason`, `explanation`, `reason_codes`, `authorization_id`, `escalation_id`, `escalation_expires_at`, `grant_id`, `decision_id`, `dossier_id`, `policy_version` and `mode`.

In Observe, each item carries `verdict`, `binding`, `next_step`, `rule`, `explanation`, `reason_codes`, `dossier_id`, `decision_id`, `verification_url`, `policy_version`, `outcome` and `mode`.

In both, the original item is under `input`, so the step on Allow can use `{{$json.input.<field>}}`. Binary data passes through unchanged.

As an AI Agent tool, the node returns every item on one output, because an agent reads only a tool's first output. The agent reads `verdict`, `next_step` and `reason` to tell an allowed call from one that is waiting for approval or blocked.

## Resume after approval

When Enforce sends an item to Escalate with `AWAIT_APPROVAL`, the workflow stops there. A second workflow runs the step once it is approved:

1. **Decionis Approval Trigger**, Outcome: Approved. It polls Decionis every minute or at the interval you set. The first poll after you activate the workflow records what is already there, so old approvals never replay.
2. **Decionis › Claim Grant**, with Escalation ID `{{ $json.escalation_id }}`. It returns the approved action under `action` (`action_type`, `resource`, `amount`, `currency`, `context`), plus `claim_token`, `execution_token` and `claim_expires_at`. A grant can be claimed once, within five minutes of approval. If Claim Grant fails, the step must not run: keep its On Error setting at **Stop Workflow**, or use **Continue (using error output)**. Never use plain **Continue**.
3. **The protected step.** Map it from Claim Grant's `action`, not from the original record: the approver approved exactly those values. Set its On Error to **Continue (using error output)**.
4. **Decionis › Record Result** on the step's success output, with Outcome **Committed**. Add a second one on its error output, with Outcome **Failed**. Map Escalation ID, Execution Token and Claim Token from Claim Grant. Record the result before `claim_expires_at`. Without it, the claim is recorded as unknown and later approvals for the same resource wait until someone resolves it in Decionis.

`examples/resume-after-approval.json` in this package is that workflow, ready to import.

The trigger only sees approvals asked for with the same API key. It reads up to 50 settled outcomes per poll, so poll at least as often as that many approvals settle.

### Which trigger

| Trigger                               | Use it on                                           | How fast                                                                   |
| ------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------- |
| **Decionis Instant Approval Trigger** | n8n Cloud                                           | As soon as the approval settles. Decionis posts to the workflow's webhook. |
| **Decionis Approval Trigger**         | Self-hosted n8n, or n8n Cloud if you prefer polling | Every minute, or at the interval you set.                                  |

Decionis delivers webhooks only to known platform hosts, so the instant trigger needs an n8n Cloud address (`*.app.n8n.cloud`). On self-hosted n8n, activating it fails with "Instant approvals need n8n Cloud". Use the polling trigger there: at one minute it stays well inside the five minutes an approval can be claimed.

Both triggers emit the same item, so Claim Grant and the steps after it work with either. The instant trigger registers its webhook when you activate the workflow and removes it when you deactivate it. A retried delivery can repeat an outcome; that is harmless, because a grant can be claimed only once. Its items carry `authorization_id` as null, since the delivery names only the escalation.

With **All Outcomes**, the trigger also reports `REJECTED`, `BLOCKED`, `EXPIRED` (nobody approved in time), `GRANT_EXPIRED` (approved, but not claimed within five minutes), `CANCELLED` and `FAILED`, for notifications.

## Errors

Enforce, Claim Grant, Record Result and the trigger need an organization API key with the `decision:write` scope. Observe also accepts `decision:run`.

In Enforce, a failed request stops the node with a message that says what to do: a rejected key (401), a key without decision scope (403), a plan limit (402), a request Decionis couldn't read (400), or Decionis being busy or unavailable (429 and 5xx). With **Continue On Fail** on, the item leaves on Block with the reason in `error`. A failed request never sends an item to Allow in Enforce.

A refused Claim Grant fails with "Nothing may run" and the reason: `ALREADY_CLAIMED`, `GRANT_EXPIRED`, `APPROVAL_PENDING` or `APPROVAL_<outcome>`.

## Without the community node

An HTTP Request node can call the same endpoint, `POST https://api.decionis.com/v1/protocol/evaluate-decision`, with an IF node on the verdict. The recipe and example workflows are at <https://decionis.com/docs/automation-connectors#n8n>.

## Licence

MIT
