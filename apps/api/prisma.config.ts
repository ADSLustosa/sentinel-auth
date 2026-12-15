import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "prisma/config";

// O Prisma 7 não lê o .env sozinho. Localmente, carrega o .env da raiz do
// repositório; no CI, as variáveis vêm do ambiente e o arquivo não existe.
// Variáveis já definidas no ambiente têm prioridade sobre o arquivo.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // O prisma generate não precisa de banco; os comandos de migração precisam
  // e falham com uma mensagem clara se a URL não existir.
  ...(url === undefined ? {} : { datasource: { url } }),
});
