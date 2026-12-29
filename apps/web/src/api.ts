/** Erro de uma chamada à API, com o código que a API devolveu. */
export class ApiError extends Error {
  override readonly name = "ApiError";

  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(`${status} ${code}`);
  }
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

// Só caminhos relativos da API: nada de URL absoluta ou "//host".
const API_PATH = /^\/(?!\/)[A-Za-z0-9/_\-?=&.%]*$/;

/**
 * Cliente da API. Tudo vai para /api na mesma origem, com os cookies da
 * sessão (credentials: same-origin). O front-end nunca vê o token: os cookies
 * são HttpOnly.
 */
export function createApi(fetchImpl: FetchLike = (u, i) => fetch(u, i)) {
  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T | null> {
    if (!API_PATH.test(path)) {
      throw new Error("Only a relative API path is allowed");
    }
    let response: Response;
    try {
      response = await fetchImpl(`/api${path}`, {
        method,
        credentials: "same-origin",
        headers:
          body === undefined ? {} : { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError(0, "network_error");
    }
    const text = await response.text();
    const data: unknown = text === "" ? null : safeJson(text);
    if (!response.ok) {
      const code =
        typeof data === "object" && data !== null && "error" in data
          ? String((data as { error: unknown }).error)
          : "unexpected_error";
      const retry = Number(response.headers.get("retry-after"));
      throw new ApiError(
        response.status,
        code,
        Number.isFinite(retry) && retry > 0 ? retry : null,
      );
    }
    return data as T | null;
  }

  return {
    get: <T>(path: string) => request<T>("GET", path),
    post: <T>(path: string, body: unknown = {}) =>
      request<T>("POST", path, body),
    delete: <T>(path: string, body?: unknown) =>
      request<T>("DELETE", path, body),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const api = createApi();

/** Mensagens que a interface mostra para cada código de erro da API. */
export const messages: Record<string, string> = {
  invalid_credentials: "Email or password is incorrect.",
  invalid_request: "Please check the fields and try again.",
  password_too_short: "Use at least 15 characters.",
  password_too_long: "Use at most 128 characters.",
  password_breached:
    "This password appears in known data breaches. Choose another one.",
  breach_check_unavailable:
    "We could not check the password right now. Try again in a moment.",
  too_many_attempts: "Too many attempts. Wait a moment and try again.",
  rate_limit_unavailable: "Sign-in is temporarily unavailable.",
  invalid_mfa_code: "That code is not valid.",
  mfa_challenge_expired: "The verification step expired. Sign in again.",
  mfa_already_enabled: "Two-step verification is already on.",
  mfa_setup_required: "Start the setup again.",
  passkey_verification_failed: "The passkey could not be verified.",
  passkey_not_found: "That passkey no longer exists.",
  admin_mfa_required:
    "Turn on two-step verification or add a passkey to open the console.",
  forbidden: "You do not have access to this area.",
  analyst_unavailable: "The analyst is not available right now.",
  analysis_invalid: "The analyst's answer was discarded. Try again later.",
  network_error: "Could not reach the server.",
  unauthenticated: "Your session ended. Sign in again.",
};

export const describeError = (error: unknown): string =>
  error instanceof ApiError
    ? (messages[error.code] ?? "Something went wrong.")
    : "Something went wrong.";
