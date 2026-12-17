import { describe, expect, it } from "vitest";
import {
  deriveArgon2id,
  hashPassword,
  verifyPassword,
} from "../src/auth/password-hasher.ts";

// Custo mínimo para os testes que não medem custo: formato e verificação
// não dependem dele, e a suíte continua rápida.
const cheap = { memory: 64, passes: 1, parallelism: 1 };

describe("password hasher", () => {
  it("matches the Argon2id test vector from RFC 9106", async () => {
    const hash = await deriveArgon2id({
      password: Buffer.alloc(32, 0x01),
      salt: Buffer.alloc(16, 0x02),
      secret: Buffer.alloc(8, 0x03),
      associatedData: Buffer.alloc(12, 0x04),
      memory: 32,
      passes: 3,
      parallelism: 4,
      hashLength: 32,
    });

    expect(hash.toString("hex")).toBe(
      "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659",
    );
  });

  it("hashes with the OWASP cost in PHC format", async () => {
    const stored = await hashPassword("correct horse battery staple");

    expect(stored).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
  });

  it("uses a new salt for every hash", async () => {
    const first = await hashPassword("same password", cheap);
    const second = await hashPassword("same password", cheap);

    expect(first).not.toBe(second);
  });

  it("verifies the right password and rejects a wrong one", async () => {
    const stored = await hashPassword("correct horse battery staple", cheap);

    await expect(
      verifyPassword("correct horse battery staple", stored),
    ).resolves.toBe(true);
    await expect(
      verifyPassword("correct horse battery stapl", stored),
    ).resolves.toBe(false);
  });

  it("verifies with the cost stored in the hash", async () => {
    const stored = await hashPassword("old cost", { ...cheap, passes: 3 });

    expect(stored).toContain("m=64,t=3,p=1");
    await expect(verifyPassword("old cost", stored)).resolves.toBe(true);
  });

  it("rejects a hash in another format", async () => {
    await expect(
      verifyPassword("any", "$2b$10$abcdefghijklmnopqrstuuWfwhyQ1Uxh6yvdmJ"),
    ).rejects.toThrow("Unsupported password hash format");
  });
});
