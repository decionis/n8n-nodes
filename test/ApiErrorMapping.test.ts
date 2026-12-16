import { describe, expect, it } from "vitest";

import { ApiErrorMapping } from "../nodes/Decionis/ApiErrorMapping";

describe("ApiErrorMapping.status", () => {
  it("reads the status from each shape n8n throws", () => {
    expect(ApiErrorMapping.status({ httpCode: "401" })).toBe(401);
    expect(ApiErrorMapping.status({ response: { status: 402 } })).toBe(402);
    expect(ApiErrorMapping.status({ statusCode: 429 })).toBe(429);
    expect(ApiErrorMapping.status({ cause: { response: { status: 503 } } })).toBe(503);
    expect(ApiErrorMapping.status(new Error("ECONNREFUSED"))).toBeNull();
  });
});

describe("ApiErrorMapping.apiMessage", () => {
  it("reads Decionis's message from a parsed or raw body", () => {
    expect(ApiErrorMapping.apiMessage({ response: { data: { message: "plan cap" } } })).toBe(
      "plan cap",
    );
    expect(ApiErrorMapping.apiMessage({ response: { body: '{"error":"VALIDATION_ERROR"}' } })).toBe(
      "VALIDATION_ERROR",
    );
    expect(ApiErrorMapping.apiMessage({ context: { data: { message: "nested" } } })).toBe("nested");
    expect(ApiErrorMapping.apiMessage({})).toBeNull();
  });
});

describe("ApiErrorMapping.describe", () => {
  it("says what to do for each status", () => {
    const at = (status: number) => ApiErrorMapping.describe({ response: { status } });

    expect(at(401).description).toMatch(/Decionis API credential/);
    expect(at(403).description).toMatch(
      /decision:write scope \(Observe also accepts decision:run\)/,
    );
    expect(at(402).description).toMatch(/Upgrade the plan/);
    expect(at(400).description).toMatch(/Check Action, Amount/);
    expect(at(429).description).toMatch(/Retry On Fail/);
    expect(at(500).message).toBe("Decionis could not decide right now (500)");
    expect(at(503).description).toMatch(/Idempotency Key makes a retry safe/);
    expect(at(409).message).toBe("Decionis returned HTTP 409");
  });

  it("adds Decionis's own message where it helps", () => {
    const failure = ApiErrorMapping.describe({
      response: { status: 400, data: { message: "decision_type: Required" } },
    });
    expect(failure.description).toMatch(/Decionis said: decision_type: Required/);
  });

  it("points at the base URL and the network when no response arrived", () => {
    const failure = ApiErrorMapping.describe(new Error("getaddrinfo ENOTFOUND"));
    expect(failure.status).toBeNull();
    expect(failure.message).toBe("Could not reach Decionis");
    expect(failure.description).toMatch(/Base URL/);
  });
});
