import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DecionisApi } from "../credentials/DecionisApi.credentials";

describe("DecionisApi credential", () => {
  const credential = new DecionisApi();

  it("declares the credential identity", () => {
    expect(credential.name).toBe("decionisApi");
    expect(credential.displayName).toBe("Decionis API");
  });

  it("shows the Decionis mark for light and dark themes, and both files ship", () => {
    expect(credential.icon).toEqual({
      light: "file:../nodes/Decionis/decionis.svg",
      dark: "file:../nodes/Decionis/decionis.dark.svg",
    });
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    for (const file of ["decionis.svg", "decionis.dark.svg"]) {
      const svg = readFileSync(join(root, "nodes", "Decionis", file), "utf8");
      expect(svg).toMatch(/^<svg /);
      expect(svg).not.toContain("<image");
    }
    const build = (
      JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
        scripts: { build: string };
      }
    ).scripts.build;
    expect(build).toContain("decionis.dark.svg");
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
