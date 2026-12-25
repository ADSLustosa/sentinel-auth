import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { encodeBase32 } from "./base32.ts";

/** Parâmetros que todo app autenticador entende: SHA-1, 6 dígitos, 30 s. */
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

// Um passo para cada lado cobre relógios até ~30 s fora de hora.
const DRIFT_STEPS = 1;

/** Segredo novo de 160 bits, o tamanho recomendado pela RFC 4226. */
export function newTotpSecret(): Buffer {
  return randomBytes(20);
}

/** Código HOTP (RFC 4226) do passo de tempo dado: a base do TOTP (RFC 6238). */
export function generateTotp(
  secret: Buffer,
  step: number,
  digits: number = TOTP_DIGITS,
): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  // Truncamento dinâmico: o último nibble escolhe 4 bytes do HMAC.
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/**
 * Confere o código no passo atual e num passo de tolerância para cada lado.
 * Devolve o passo aceito (para impedir o reuso do mesmo código) ou null.
 */
export function verifyTotp(
  secret: Buffer,
  code: string,
  nowMs: number = Date.now(),
): number | null {
  if (!/^\d{6}$/.test(code)) {
    return null;
  }
  const current = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
  const given = Buffer.from(code);
  let accepted: number | null = null;
  // Confere todos os passos, sem parar no primeiro: o tempo não depende de
  // qual passo bateu.
  for (let drift = -DRIFT_STEPS; drift <= DRIFT_STEPS; drift++) {
    const expected = Buffer.from(generateTotp(secret, current + drift));
    if (timingSafeEqual(expected, given)) {
      accepted = current + drift;
    }
  }
  return accepted;
}

/** URI que o app autenticador lê pelo QR code (formato Key URI). */
export function otpauthUri(input: {
  readonly issuer: string;
  readonly account: string;
  readonly secret: Buffer;
}): string {
  const issuer = encodeURIComponent(input.issuer);
  const label = `${issuer}:${encodeURIComponent(input.account)}`;
  const params = new URLSearchParams({
    secret: encodeBase32(input.secret),
    issuer: input.issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
