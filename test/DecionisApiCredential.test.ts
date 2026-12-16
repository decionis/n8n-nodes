import { describe, expect, it } from "vitest";

import { DecionisApi } from "../credentials/DecionisApi.credentials";

describe("DecionisApi credential", () => {
  const credential = new DecionisApi();

  it("declares the credential identity", () => {
    expect(credential.name).toBe("decionisApi");
    expect(credential.displayName).toBe("Decionis API");
  });

  it("masks the API key and defaults the base URL to production", () => {
    const apiKey = credential.properties.find((property) => property.name === "apiKey");
    expect(apiKey?.required).toBe(true);
    expect(apiKey?.typeOptions).toEqual({ password: true });

    const baseUrl = credential.properties.find((property) => property.name === "baseUrl");
    expect(baseUrl?.default).toBe("https://api.decionis.com");
  });

  it("authenticates with the same Bearer header the Decionis API accepts from Zapier", () => {
    expect(credential.authenticate).toEqual({
      type: "generic",
      properties: {
        headers: {
          Authorization: "=Bearer {{$credentials.apiKey}}",
        },
      },
    });
  });

  it("tests the credential against the same identity endpoint as the Zapier integration", () => {
    expect(credential.test.request.baseURL).toBe("={{$credentials.baseUrl}}");
    expect(credential.test.request.url).toBe("/v1/zapier/me");
  });
});
