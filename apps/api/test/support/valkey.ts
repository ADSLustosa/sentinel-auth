import { randomBytes } from "node:crypto";
import {
  GenericContainer,
  type StartedTestContainer,
  Wait,
} from "testcontainers";

/** A mesma imagem do compose.yaml, fixada pelo digest. */
const valkeyImage =
  "valkey/valkey:9.2.2-alpine@sha256:ae04a5023e8dcdcf6aee74542ca38e1e55769bad888e7b2fb99c232b6a63b21a";

export interface StartedValkey {
  readonly container: StartedTestContainer;
  /** URL com a senha, no formato da VALKEY_URL. */
  readonly url: string;
}

/**
 * Sobe um Valkey com senha, configurado por arquivo como no Compose (a senha
 * não aparece na linha de comando do processo). Senha aleatória a cada execução.
 */
export async function startValkey(): Promise<StartedValkey> {
  const password = randomBytes(24).toString("hex");
  const container = await new GenericContainer(valkeyImage)
    .withCopyContentToContainer([
      {
        content: `requirepass ${password}\n`,
        target: "/usr/local/etc/valkey/valkey.conf",
        mode: 0o644,
      },
    ])
    .withCommand(["valkey-server", "/usr/local/etc/valkey/valkey.conf"])
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(6379);
  return { container, url: `redis://:${password}@${host}:${port}` };
}
