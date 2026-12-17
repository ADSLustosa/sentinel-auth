import { describe, expect, it } from "vitest";
import {
  BreachCheckUnavailableError,
  createBreachChecker,
  type FetchLike,
} from "../src/auth/breached-password.ts";

// PREFIX + SUFFIX formam o SHA-1 de "password" (confira com sha1sum).
const PREFIX = "5BAA6";
const SUFFIX = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";
const OTHER = "0018A45C4D1DEF81644B54AB7F969B88D65";

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

/** fetch falso que responde sempre o mesmo e guarda as chamadas. */
function fakeFetch(body: string, status = 200) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(body, { status });
  };
  return { fetch, calls };
}

describe("breached password check", () => {
  it("sends only the first 5 characters of the SHA-1, with padding", async () => {
    const { fetch, calls } = fakeFetch(`${OTHER}:3\n`);

    await createBreachChecker({ fetch })("password");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `https://api.pwnedpasswords.com/range/${PREFIX}`,
    );
    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get("add-padding")).toBe("true");
    expect(headers.get("user-agent")).toBe("sentinel-auth");
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("reports a password found with a positive count", async () => {
    const { fetch } = fakeFetch(`${OTHER}:3\r\n${SUFFIX}:52256179\r\n`);

    await expect(createBreachChecker({ fetch })("password")).resolves.toBe(
      true,
    );
  });

  it("reports a password that is not in the range", async () => {
    const { fetch } = fakeFetch(`${OTHER}:3\r\n`);

    await expect(createBreachChecker({ fetch })("password")).resolves.toBe(
      false,
    );
  });

  it("ignores padding entries with a count of 0", async () => {
    const { fetch } = fakeFetch(`${SUFFIX}:0\r\n${OTHER}:0\r\n`);

    await expect(createBreachChecker({ fetch })("password")).resolves.toBe(
      false,
    );
  });

  it("fails on an HTTP error", async () => {
    const { fetch } = fakeFetch("Service Unavailable", 503);

    await expect(createBreachChecker({ fetch })("password")).rejects.toThrow(
      BreachCheckUnavailableError,
    );
  });

  it("fails on a response that is not range data", async () => {
    // Ex.: a página de login de um Wi-Fi público respondendo 200.
    for (const body of ["<html>Sign in to Wi-Fi</html>", ""]) {
      const { fetch } = fakeFetch(body);

      await expect(createBreachChecker({ fetch })("password")).rejects.toThrow(
        "Malformed breach check response",
      );
    }
  });

  it("fails when the request takes longer than the timeout", async () => {
    // Só termina quando o sinal de timeout aborta a requisição. O timer do
    // AbortSignal.timeout não segura o processo vivo (unref); o keepAlive
    // faz o papel da conexão aberta que uma requisição real teria.
    const hang: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        const keepAlive = setTimeout(() => {}, 5_000);
        init.signal?.addEventListener("abort", () => {
          clearTimeout(keepAlive);
          reject(init.signal?.reason);
        });
      });

    await expect(
      createBreachChecker({ fetch: hang, timeoutMs: 20 })("password"),
    ).rejects.toThrow(BreachCheckUnavailableError);
  });
});
