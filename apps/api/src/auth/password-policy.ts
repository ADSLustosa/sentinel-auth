/** NIST SP 800-63B-4: no mínimo 15 caracteres quando a senha é o único fator. */
export const MIN_PASSWORD_LENGTH = 15;
/** Teto que limita o custo do hash; o NIST pede aceitar pelo menos 64. */
export const MAX_PASSWORD_LENGTH = 128;

export type PasswordPolicyResult =
  | { readonly ok: true; readonly password: string }
  | { readonly ok: false; readonly reason: "too_short" | "too_long" };

/**
 * Normaliza a senha em NFKC e mede o tamanho em code points.
 * Quem chama deve gerar o hash da senha devolvida, já normalizada.
 */
export function checkPasswordPolicy(raw: string): PasswordPolicyResult {
  const password = raw.normalize("NFKC");
  // O spread percorre code points; .length contaria unidades UTF-16.
  const length = [...password].length;

  if (length < MIN_PASSWORD_LENGTH) {
    return { ok: false, reason: "too_short" };
  }
  if (length > MAX_PASSWORD_LENGTH) {
    return { ok: false, reason: "too_long" };
  }
  return { ok: true, password };
}
