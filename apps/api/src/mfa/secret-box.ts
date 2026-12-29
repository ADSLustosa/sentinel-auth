import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const NONCE_BYTES = 12;
const FORMAT =
  /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{22})$/;

/**
 * Cifra segredos que o servidor precisa ler de volta (o segredo TOTP não pode
 * virar hash: o código é calculado a partir dele). AES-256-GCM autentica o
 * conteúdo, e o contexto (o ID do usuário) entra como dado associado: um valor
 * copiado para a linha de outro usuário não abre.
 *
 * Formato: v1.<nonce>.<cifrado>.<tag>, tudo em base64url.
 */
export class SecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) {
      throw new Error("Secret box key must be 32 bytes");
    }
  }

  seal(plain: Buffer, context: string): string {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, nonce, body, tag]
      .map((part) =>
        typeof part === "string" ? part : part.toString("base64url"),
      )
      .join(".");
  }

  /** Lança erro se o valor foi alterado, é de outro contexto ou de outra chave. */
  open(sealed: string, context: string): Buffer {
    const match = FORMAT.exec(sealed);
    if (match === null) {
      throw new Error("Invalid sealed value format");
    }
    const [, nonce = "", body = "", tag = ""] = match;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      Buffer.from(nonce, "base64url"),
    );
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(body, "base64url")),
      decipher.final(),
    ]);
  }
}
