import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: {
    decorator: { legacy: true, emitDecoratorMetadata: true },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
