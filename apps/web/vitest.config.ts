import { defineConfig } from "vitest/config";

// Testes de unidade ficam em test/; os de ponta a ponta (e2e/) são do Playwright.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
