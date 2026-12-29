import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: {
    decorator: { legacy: true, emitDecoratorMetadata: true },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Com todos os arquivos em paralelo, os hashes Argon2id do arranque
    // disputam as 4 threads do libuv e o primeiro login pode passar de 5 s.
    testTimeout: 15_000,
    // O mesmo vale para os ganchos: um beforeEach que limpa o Valkey
    // pode esperar mais de 10 s pela CPU no arranque da suite.
    hookTimeout: 30_000,
    env: {
      // O Testcontainers sobe o Ryuk, que apaga contêineres órfãos, pela
      // tag; aqui ele fica fixado pelo digest, como as outras imagens.
      RYUK_CONTAINER_IMAGE:
        "testcontainers/ryuk:0.14.0@sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0",
    },
  },
});
