import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Versão falsa e local da Messages API da Anthropic: guarda cada requisição
 * recebida e responde com o texto configurado. Nenhum teste chama a API real.
 */
export interface AnthropicRequest {
  readonly model: string;
  readonly max_tokens: number;
  readonly system: string;
  readonly messages: Array<{ role: string; content: string }>;
}

export interface FakeAnthropic {
  readonly url: string;
  readonly requests: Array<{
    headers: IncomingMessage["headers"];
    body: AnthropicRequest;
  }>;
  reply: string;
  status: number;
  close(): Promise<void>;
}

export async function startFakeAnthropic(): Promise<FakeAnthropic> {
  const state = {
    requests: [] as FakeAnthropic["requests"],
    reply: "{}",
    status: 200,
  };
  const server: Server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      state.requests.push({ headers: request.headers, body: JSON.parse(raw) });
      response.writeHead(state.status, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          id: "msg_fake",
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: state.reply }],
          stop_reason: "end_turn",
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    get requests() {
      return state.requests;
    },
    get reply() {
      return state.reply;
    },
    set reply(value: string) {
      state.reply = value;
    },
    get status() {
      return state.status;
    },
    set status(value: number) {
      state.status = value;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
