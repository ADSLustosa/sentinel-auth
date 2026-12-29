import { createHash, randomBytes } from "node:crypto";
import { encodeBase32 } from "./base32.ts";

/** Quantos códigos de recuperação cada usuário recebe de uma vez. */
export const RECOVERY_CODE_COUNT = 10;

// 10 caracteres base32 = 50 bits aleatórios por código: com o limite de
// tentativas, adivinhar um é inviável. Por isso um SHA-256 basta como hash
// (Argon2id serve para segredos de baixa entropia, como senhas).
const CODE = /^[a-z2-7]{10}$/;

/** Códigos novos, no formato xxxxx-xxxxx. Mostrados ao usuário uma única vez. */
export function newRecoveryCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODE_COUNT) {
    const raw = encodeBase32(randomBytes(7)).slice(0, 10).toLowerCase();
    codes.add(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return [...codes];
}

/** Aceita maiúsculas, espaços e o hífen; devolve null se não pode ser um código. */
export function normalizeRecoveryCode(input: string): string | null {
  const clean = input.replace(/[\s-]/g, "").toLowerCase();
  return CODE.test(clean) ? clean : null;
}

/** O que vai para o banco: o SHA-256 do código normalizado, em base64url. */
export function hashRecoveryCode(normalized: string): string {
  return createHash("sha256").update(normalized).digest("base64url");
}
