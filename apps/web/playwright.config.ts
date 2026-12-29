import { defineConfig, devices } from "@playwright/test";

/**
 * Testes de ponta a ponta: navegador real contra o front-end (Vite) e a API
 * compilada (apps/api/dist), com PostgreSQL e Valkey de verdade (os do
 * Compose localmente, os services do GitHub Actions no CI).
 *
 * Variáveis exigidas: DATABASE_URL, VALKEY_URL, MFA_ENCRYPTION_KEY.
 */
const required = ["DATABASE_URL", "VALKEY_URL", "MFA_ENCRYPTION_KEY"];
for (const name of required) {
  if (!process.env[name]) {
    throw new Error(`E2E needs ${name}; see docs/OPERATIONS.md`);
  }
}

const apiEnv = {
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  VALKEY_URL: process.env.VALKEY_URL ?? "",
  MFA_ENCRYPTION_KEY: process.env.MFA_ENCRYPTION_KEY ?? "",
  APP_ORIGIN: "http://localhost:5173",
  PWNED_PASSWORDS_URL: "http://127.0.0.1:8787",
  HOST: "127.0.0.1",
  PORT: "3000",
  NODE_ENV: "test",
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    // Permite apontar para um Chromium já instalado (opcional).
    ...(process.env.E2E_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } }
      : {}),
  },
  webServer: [
    {
      command: "node e2e/fake-pwned-passwords.mjs",
      port: 8787,
      reuseExistingServer: false,
    },
    {
      command: "node ../api/dist/main.js",
      url: "http://127.0.0.1:3000/health",
      env: apiEnv,
      reuseExistingServer: false,
    },
    {
      command: "npx --no-install vite --port 5173 --strictPort",
      url: "http://localhost:5173",
      reuseExistingServer: false,
    },
  ],
});
