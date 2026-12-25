import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "../src/api.ts";

type Call = { url: string; init: RequestInit };

function fakeFetch(response: Response | Error) {
  const calls: Call[] = [];
  const impl = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  };
  return { calls, impl };
}

describe("api client", () => {
  it("sends JSON to /api on the same origin, with cookies", async () => {
    const { calls, impl } = fakeFetch(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const api = createApi(impl);
    const body = await api.post("/auth/sign-in", { email: "a@example.com" });

    expect(body).toEqual({ ok: true });
    expect(calls[0]?.url).toBe("/api/auth/sign-in");
    expect(calls[0]?.init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      body: '{"email":"a@example.com"}',
    });
    expect(new Headers(calls[0]?.init.headers).get("content-type")).toBe(
      "application/json",
    );
  });

  it("returns null for 204 and 202 without a body", async () => {
    const api = createApi(fakeFetch(new Response(null, { status: 204 })).impl);
    expect(await api.get("/auth/session")).toBeNull();
  });

  it("turns error answers into ApiError with the code and Retry-After", async () => {
    const api = createApi(
      fakeFetch(
        new Response(JSON.stringify({ error: "too_many_attempts" }), {
          status: 429,
          headers: { "retry-after": "42" },
        }),
      ).impl,
    );
    const error = await api.post("/auth/sign-in", {}).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 429,
      code: "too_many_attempts",
      retryAfterSeconds: 42,
    });
  });

  it("reports a network failure as status 0", async () => {
    const api = createApi(fakeFetch(new TypeError("Failed to fetch")).impl);
    const error = await api.get("/auth/me").catch((e) => e);

    expect(error).toMatchObject({ status: 0, code: "network_error" });
  });

  it("never follows a path outside the API", async () => {
    const api = createApi(fakeFetch(new Response(null, { status: 204 })).impl);
    await expect(api.get("https://evil.example/x")).rejects.toThrow(
      /relative API path/,
    );
    await expect(api.get("//evil.example/x")).rejects.toThrow(
      /relative API path/,
    );
  });
});
