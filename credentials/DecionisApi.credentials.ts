import type {
  IAuthenticateGeneric,
  ICredentialTestRequest,
  ICredentialType,
  Icon,
  INodeProperties,
} from "n8n-workflow";

/**
 * Decionis organization API key credential.
 *
 * The Decionis API accepts the key as `Authorization: Bearer <key>`, the same
 * header the Zapier integration sends (its OAuth token is an org API key). The
 * key names its workspace, so the node never sends an org_id. The credential
 * test calls the identity endpoint Zapier's auth test uses, which accepts any
 * org API key.
 */
export class DecionisApi implements ICredentialType {
  name = "decionisApi";

  displayName = "Decionis API";

  icon: Icon = {
    light: "file:../nodes/Decionis/decionis.svg",
    dark: "file:../nodes/Decionis/decionis.dark.svg",
  };

  documentationUrl = "https://decionis.com/integrations/n8n";

  properties: INodeProperties[] = [
    {
      displayName: "API Key",
      name: "apiKey",
      type: "string",
      typeOptions: { password: true },
      required: true,
      default: "",
      description:
        "An organization API key from your Decionis workspace. The key names the workspace, so no workspace ID is needed.",
    },
    {
      displayName: "Base URL",
      name: "baseUrl",
      type: "string",
      default: "https://api.decionis.com",
      description: "Change this only for a self-hosted or staging Decionis deployment",
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: "generic",
    properties: {
      headers: {
        Authorization: "=Bearer {{$credentials.apiKey}}",
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: "={{$credentials.baseUrl}}",
      url: "/v1/zapier/me",
    },
  };
}
