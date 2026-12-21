import { randomBytes } from "node:crypto";
import { Injectable, type OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.ts";
import { SessionStore } from "../sessions/session-store.ts";
import { hashPassword, verifyPassword } from "./password-hasher.ts";
import { MAX_PASSWORD_LENGTH } from "./password-policy.ts";

/** De onde veio a tentativa: vai para login_events (e, depois, para o risco). */
export interface SignInClient {
  readonly ipAddress: string;
  readonly userAgent: string | undefined;
}

@Injectable()
export class SignInService implements OnModuleInit {
  // Hash de uma senha aleatória que ninguém conhece, gerado na subida.
  private dummyHash = "";

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionStore,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hashPassword(randomBytes(32).toString("base64url"));
  }

  /**
   * Confere e-mail e senha, registra a tentativa e, se der certo, abre uma
   * sessão. Devolve o token da sessão, ou undefined para credenciais inválidas
   * (sem dizer se o erro foi no e-mail ou na senha).
   */
  async signIn(
    email: string,
    rawPassword: string,
    client: SignInClient,
  ): Promise<string | undefined> {
    // Mesma normalização do cadastro: "４２" e "42" são a mesma senha.
    const password = rawPassword.normalize("NFKC");
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordCredential: { select: { hash: true } } },
    });
    const stored = user?.passwordCredential?.hash;

    let valid = false;
    // Acima do teto nenhuma senha foi cadastrada: nem gasta o Argon2id.
    if ([...password].length <= MAX_PASSWORD_LENGTH) {
      // Sem conta, confere contra o hash descartável: o Argon2id roda do mesmo
      // jeito e o tempo de resposta não revela quais e-mails existem.
      const matches = await verifyPassword(password, stored ?? this.dummyHash);
      valid = matches && stored !== undefined;
    }

    await this.prisma.loginEvent.create({
      data: {
        userId: user?.id ?? null,
        ipAddress: client.ipAddress,
        // exactOptionalPropertyTypes: "sem valor" no banco é null, não undefined.
        userAgent: client.userAgent ?? null,
        outcome: valid ? "SUCCEEDED" : "FAILED",
      },
    });

    return valid && user
      ? this.sessions.create(user.id, {
          ipAddress: client.ipAddress,
          userAgent: client.userAgent ?? null,
        })
      : undefined;
  }
}
