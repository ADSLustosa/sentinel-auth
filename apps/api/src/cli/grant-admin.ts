import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

/**
 * Dá o papel de administrador a uma conta existente. Comando de operação, fora
 * da API de propósito: nenhuma rota HTTP promove usuários.
 *
 *   npm run admin:grant --workspace apps/api -- ops@example.com
 *
 * O painel só abre depois que a conta liga um segundo fator.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
}

export async function grantAdmin(
  prisma: PrismaClient,
  rawEmail: string,
): Promise<boolean> {
  const email = rawEmail.trim().toLowerCase();
  const updated = await prisma.user.updateMany({
    where: { email },
    data: { role: "ADMIN" },
  });
  return updated.count === 1;
}

async function main(): Promise<void> {
  const email = process.argv[2];
  const databaseUrl = process.env.DATABASE_URL;
  if (email === undefined || databaseUrl === undefined) {
    console.error("usage: npm run admin:grant -- <email> (DATABASE_URL set)");
    process.exitCode = 2;
    return;
  }
  const prisma = createPrismaClient(databaseUrl);
  try {
    if (await grantAdmin(prisma, email)) {
      console.log(
        "Admin role granted. The console opens once the account has a second factor.",
      );
    } else {
      console.error("No account with that email.");
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

// Só roda quando chamado como comando, não quando importado pelos testes.
if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
