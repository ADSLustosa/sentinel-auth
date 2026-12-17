import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Servidor HTTP local que responde como a API Pwned Passwords. */
export interface FakePwnedPasswords {
  readonly url: string;
  /** Senhas que esta base falsa considera vazadas. */
  readonly breached: Set<string>;
  /** Prefixos consultados, na ordem em que chegaram. */
  readonly prefixes: string[];
  /** false: responde 503, como uma API fora do ar. */
  available: boolean;
  close(): Promise<void>;
}

const sha1 = (text: string): string =>
  createHash("sha1").update(text, "utf8").digest("hex").toUpperCase();

export async function startFakePwnedPasswords(): Promise<FakePwnedPasswords> {
  const server = createServer((request, response) => {
    const prefix = /^\/range\/([0-9A-F]{5})$/.exec(request.url ?? "")?.[1];
    if (!fake.available || prefix === undefined) {
      response.writeHead(503).end();
      return;
    }
    fake.prefixes.push(prefix);
    const lines = [...fake.breached]
      .map(sha1)
      .filter((hash) => hash.startsWith(prefix))
      .map((hash) => `${hash.slice(5)}:1`);
    // Uma entrada de preenchimento, como as do Add-Padding.
    lines.push(`${"0".repeat(35)}:0`);
    response
      .writeHead(200, { "content-type": "text/plain" })
      .end(lines.join("\r\n"));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const fake: FakePwnedPasswords = {
    url: `http://127.0.0.1:${port}`,
    breached: new Set(),
    prefixes: [],
    available: true,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
  return fake;
}
