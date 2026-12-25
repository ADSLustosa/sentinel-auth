/** Nome do cookie de sessão. O prefixo __Host- só é aceito pelo navegador com
 * Secure, Path=/ e sem Domain: o cookie fica preso a esta origem exata. */
export const SESSION_COOKIE = "__Host-session";

// Atributos fixos. Sem Max-Age/Expires: cookie de sessão do navegador; quem
// controla a validade é o servidor (inatividade e tempo total).
const ATTRIBUTES = "Path=/; Secure; HttpOnly; SameSite=Strict";

// Base64url: o único formato de token que emitimos (sem ; , espaço ou quebra).
const TOKEN = /^[A-Za-z0-9_-]+$/;

/**
 * Lê um cookie do cabeçalho Cookie. Devolve undefined se ele não existir ou
 * aparecer mais de uma vez: com dois valores, não há como saber qual é o
 * legítimo (um deles pode ter sido plantado), então nenhum é aceito.
 */
export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  if (header === undefined) {
    return undefined;
  }
  const values = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
  return values.length === 1 ? values[0] : undefined;
}

/** Valor do cabeçalho Set-Cookie que entrega o token ao navegador. */
export function sessionCookie(token: string): string {
  if (!TOKEN.test(token)) {
    throw new Error("Session token must be base64url");
  }
  return `${SESSION_COOKIE}=${token}; ${ATTRIBUTES}`;
}

/** Set-Cookie que apaga o cookie: valor vazio e Max-Age=0. */
export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}

/** Cookie do desafio de segundo fator: vive só os 5 minutos do desafio. */
export const MFA_COOKIE = "__Host-mfa";

export function mfaChallengeCookie(
  token: string,
  maxAgeSeconds: number,
): string {
  if (!TOKEN.test(token)) {
    throw new Error("Challenge token must be base64url");
  }
  return `${MFA_COOKIE}=${token}; ${ATTRIBUTES}; Max-Age=${maxAgeSeconds}`;
}

export function clearedMfaCookie(): string {
  return `${MFA_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}

/** Cookie do desafio de login com passkey: vive só os 5 minutos do desafio. */
export const WEBAUTHN_COOKIE = "__Host-webauthn";

export function webauthnCookie(token: string, maxAgeSeconds: number): string {
  if (!TOKEN.test(token)) {
    throw new Error("Challenge token must be base64url");
  }
  return `${WEBAUTHN_COOKIE}=${token}; ${ATTRIBUTES}; Max-Age=${maxAgeSeconds}`;
}

export function clearedWebauthnCookie(): string {
  return `${WEBAUTHN_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}

/** Cookie de aparelho: um sinal do motor de risco, não uma credencial. */
export const DEVICE_COOKIE = "__Host-device";
const DEVICE_MAX_AGE = 365 * 24 * 60 * 60;

export function deviceCookie(token: string): string {
  if (!TOKEN.test(token)) {
    throw new Error("Device token must be base64url");
  }
  return `${DEVICE_COOKIE}=${token}; ${ATTRIBUTES}; Max-Age=${DEVICE_MAX_AGE}`;
}
