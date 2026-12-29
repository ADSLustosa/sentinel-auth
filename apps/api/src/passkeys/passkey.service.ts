import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { APP_CONFIG, type AppConfig, webauthnRpId } from "../config/config.ts";
import { PrismaService } from "../database/prisma.service.ts";
import { ValkeyService } from "../sessions/valkey.service.ts";

/** Tempo para o usuário responder ao pedido do autenticador. */
export const CEREMONY_TTL_SECONDS = 300;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface ListedPasskey {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

/** O ID do usuário (UUID) em 16 bytes: o "user handle" que vai à passkey. */
const userHandleOf = (userId: string): Uint8Array =>
  Buffer.from(userId.replaceAll("-", ""), "hex");

const userIdOf = (handle: string): string | null => {
  const hex = Buffer.from(handle, "base64url").toString("hex");
  return hex.length === 32
    ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    : null;
};

/**
 * Passkeys (WebAuthn): cadastro com sessão aberta e login sem senha. Exige
 * verificação do usuário (biometria ou PIN no aparelho) e não pede atestação
 * do fabricante (privacidade; o que importa é a posse da chave).
 *
 * Cada desafio vale uma vez (GETDEL) e expira em 5 minutos. O desafio de
 * cadastro fica preso à sessão; o de login, a um cookie próprio.
 */
@Injectable()
export class PasskeyService {
  private readonly rpId: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly valkey: ValkeyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.rpId = webauthnRpId(config);
  }

  async list(userId: string): Promise<ListedPasskey[]> {
    const rows = await this.prisma.webauthnCredential.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    }));
  }

  async registrationOptions(
    userId: string,
    sessionId: string,
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        email: true,
        passkeys: { select: { id: true, transports: true } },
      },
    });
    const options = await generateRegistrationOptions({
      rpName: this.config.MFA_ISSUER,
      rpID: this.rpId,
      userName: user.email,
      userID: userHandleOf(userId) as Uint8Array<ArrayBuffer>,
      attestationType: "none",
      // A mesma passkey não é cadastrada duas vezes.
      excludeCredentials: user.passkeys.map((p) => ({
        id: p.id,
        transports: p.transports,
      })),
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required",
      },
      timeout: CEREMONY_TTL_SECONDS * 1000,
    });
    await this.valkey.set(
      `webauthn-registration:${sessionId}`,
      options.challenge,
      "EX",
      CEREMONY_TTL_SECONDS,
    );
    return options;
  }

  /** Confere o cadastro e guarda a chave pública. false se não conferir. */
  async register(
    userId: string,
    sessionId: string,
    name: string,
    response: RegistrationResponseJSON,
  ): Promise<boolean> {
    const challenge = await this.valkey.getdel(
      `webauthn-registration:${sessionId}`,
    );
    if (challenge === null) {
      return false;
    }
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: this.config.APP_ORIGIN,
      expectedRPID: this.rpId,
      requireUserVerification: true,
    }).catch(() => null);
    if (verification?.verified !== true) {
      return false;
    }
    const { credential } = verification.registrationInfo;
    const created = await this.prisma.webauthnCredential
      .create({
        data: {
          id: credential.id,
          userId,
          publicKey: Buffer.from(credential.publicKey),
          counter: BigInt(credential.counter),
          transports: credential.transports ?? [],
          name,
        },
      })
      .catch(() => null);
    return created !== null;
  }

  async signInOptions(): Promise<{
    token: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }> {
    // Sem lista de credenciais: a passkey é descoberta no aparelho, e a
    // resposta não revela quais contas existem.
    const options = await generateAuthenticationOptions({
      rpID: this.rpId,
      userVerification: "required",
      timeout: CEREMONY_TTL_SECONDS * 1000,
    });
    const token = randomBytes(32).toString("base64url");
    await this.valkey.set(
      this.signInKey(token),
      options.challenge,
      "EX",
      CEREMONY_TTL_SECONDS,
    );
    return { token, options };
  }

  /** Confere a assinatura e devolve o dono da passkey, ou null. */
  async signIn(
    token: string,
    response: AuthenticationResponseJSON,
  ): Promise<string | null> {
    if (!TOKEN.test(token)) {
      return null;
    }
    const challenge = await this.valkey.getdel(this.signInKey(token));
    if (challenge === null || typeof response?.id !== "string") {
      return null;
    }
    const stored = await this.prisma.webauthnCredential.findUnique({
      where: { id: response.id },
    });
    if (stored === null) {
      return null;
    }
    // O user handle da resposta precisa ser o dono da credencial.
    const handle = response.response?.userHandle;
    if (handle !== undefined && userIdOf(handle) !== stored.userId) {
      return null;
    }
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: this.config.APP_ORIGIN,
      expectedRPID: this.rpId,
      requireUserVerification: true,
      credential: {
        id: stored.id,
        publicKey: new Uint8Array(stored.publicKey),
        counter: Number(stored.counter),
        transports: stored.transports as never,
      },
    }).catch(() => null);
    if (verification?.verified !== true) {
      return null;
    }
    // Atualização condicional: um contador que não avança (clone ou corrida)
    // não passa. Autenticadores que sempre mandam 0 continuam aceitos.
    const next = BigInt(verification.authenticationInfo.newCounter);
    const updated = await this.prisma.webauthnCredential.updateMany({
      where: {
        id: stored.id,
        counter: next === 0n ? 0n : { lt: next },
      },
      data: { counter: next, lastUsedAt: new Date() },
    });
    return updated.count === 1 ? stored.userId : null;
  }

  /** Remove uma passkey do usuário. false se o ID não for dele. */
  async remove(userId: string, id: string): Promise<boolean> {
    const deleted = await this.prisma.webauthnCredential.deleteMany({
      where: { id, userId },
    });
    return deleted.count === 1;
  }

  private signInKey(token: string): string {
    return `webauthn-sign-in:${createHash("sha256").update(token).digest("base64url")}`;
  }
}
