import { argon2, randomBytes, timingSafeEqual } from "node:crypto";

/** Custo do Argon2id: memória em KiB, passadas e faixas paralelas. */
export interface Argon2idCost {
  readonly memory: number;
  readonly passes: number;
  readonly parallelism: number;
}

/** Mínimo da OWASP: 19 MiB, 2 passadas, 1 faixa. */
export const defaultCost: Argon2idCost = {
  memory: 19_456,
  passes: 2,
  parallelism: 1,
};

const SALT_BYTES = 16;
const HASH_BYTES = 32;

export interface DeriveInput extends Argon2idCost {
  readonly password: string | Buffer;
  readonly salt: Buffer;
  readonly hashLength: number;
  readonly secret?: Buffer;
  readonly associatedData?: Buffer;
}

/** Argon2id do node:crypto, transformado em Promise. */
export function deriveArgon2id(input: DeriveInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      {
        message: input.password,
        nonce: input.salt,
        memory: input.memory,
        passes: input.passes,
        parallelism: input.parallelism,
        tagLength: input.hashLength,
        secret: input.secret,
        associatedData: input.associatedData,
      },
      (error, derived) => (error ? reject(error) : resolve(derived)),
    );
  });
}

// O formato PHC usa Base64 sem o preenchimento "=" no fim.
const toB64 = (bytes: Buffer): string =>
  bytes.toString("base64").replace(/=+$/, "");

/** Gera o hash no formato PHC: $argon2id$v=19$m=…,t=…,p=…$<salt>$<hash>. */
export async function hashPassword(
  password: string,
  cost: Argon2idCost = defaultCost,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await deriveArgon2id({
    ...cost,
    password,
    salt,
    hashLength: HASH_BYTES,
  });
  const { memory: m, passes: t, parallelism: p } = cost;
  return `$argon2id$v=19$m=${m},t=${t},p=${p}$${toB64(salt)}$${toB64(hash)}`;
}

const PHC =
  /^\$argon2id\$v=19\$m=(?<m>\d{1,10}),t=(?<t>\d{1,10}),p=(?<p>\d{1,3})\$(?<salt>[A-Za-z0-9+/]{11,})\$(?<hash>[A-Za-z0-9+/]{22,})$/;

type PhcParts = Record<"m" | "t" | "p" | "salt" | "hash", string>;

/**
 * Confere a senha com um hash PHC, usando o custo gravado no próprio hash.
 * Hash em outro formato é defeito nos dados, não senha errada: lança erro.
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = PHC.exec(stored)?.groups as PhcParts | undefined;
  if (parts === undefined) {
    throw new Error("Unsupported password hash format");
  }
  const expected = Buffer.from(parts.hash, "base64");
  const actual = await deriveArgon2id({
    memory: Number(parts.m),
    passes: Number(parts.t),
    parallelism: Number(parts.p),
    password,
    salt: Buffer.from(parts.salt, "base64"),
    hashLength: expected.length,
  });
  return timingSafeEqual(actual, expected);
}
