// Versão falsa e local da API Pwned Passwords para os testes E2E: responde a
// qualquer prefixo só com linhas de preenchimento (contagem 0), ou seja,
// nenhuma senha é dada como vazada. Os testes nunca saem para a internet.
import { createServer } from "node:http";

const port = Number(process.env.FAKE_PWNED_PORT ?? 8787);
createServer((request, response) => {
  if (!/^\/range\/[0-9A-F]{5}$/.test(request.url ?? "")) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": "text/plain" });
  response.end(`${"0".repeat(35)}:0\r\n`);
}).listen(port, "127.0.0.1");
