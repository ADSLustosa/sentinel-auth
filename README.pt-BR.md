<div align="center">

<img src="assets/banner.pt-BR.svg" alt="sentinel-auth: autenticação adaptativa. Cada login recebe uma nota de risco e é liberado, desafiado ou bloqueado na hora." width="100%">

<br>
Cada login recebe uma nota de risco, e o serviço decide: liberar, pedir um segundo fator ou bloquear.

<br>

[![Licença](https://img.shields.io/github/license/ADSLustosa/sentinel-auth?style=for-the-badge)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D26%20%3C27-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7%20nativo-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Commits assinados](https://img.shields.io/badge/commits-assinados-6f42c1?style=for-the-badge&logo=git&logoColor=white)
[![CI](https://img.shields.io/github/actions/workflow/status/ADSLustosa/sentinel-auth/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/ADSLustosa/sentinel-auth/actions/workflows/ci.yml)
![Status](https://img.shields.io/badge/status-em%20desenvolvimento-d29922?style=for-the-badge)

[English](README.md) · **Português**

[Em linguagem simples](#-em-linguagem-simples) ·
[O que já existe](#-o-que-já-existe) ·
[Arquitetura](#-arquitetura) ·
[Roadmap](#-roadmap) ·
[Como começar](#-como-começar)

</div>

> [!NOTE]
> **Construído em público, uma etapa revisada por vez.** Este README só afirma o que já existe no código. O resto está marcado como _planejado_ e vira ✅ quando o pull request que o comprova é mesclado. O banner e o diagrama mostram o comportamento planejado.

---

## 💡 Em linguagem simples

> Para recrutadores, gestores e qualquer pessoa sem formação técnica. A parte técnica começa em [O que já existe](#-o-que-já-existe).

### O que é?

Quando você entra num site, a maioria dos sistemas confere uma coisa só: **a senha está certa?** O sentinel-auth faz uma segunda pergunta: **essa tentativa parece com você?**

![Como o sentinel-auth julga cada login: a requisição passa por verificações de contexto e por um motor de risco feito de regras e de um modelo de ML, e então é liberada, desafiada com um segundo fator ou bloqueada. Um analista com LLM resume os incidentes fora do caminho do login.](assets/how-it-works.pt-BR.svg)

<sub>Comportamento planejado, construído nas etapas 8 a 10 do [roadmap](#-roadmap).</sub>

### Uma analogia

Pense na tela de login como a **entrada de uma agência bancária**:

| Na entrada do banco                                                                   | No sentinel-auth                                             |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| O cliente de sempre, no horário de sempre, entra direto                               | Dispositivo conhecido e padrão habitual: **acesso liberado** |
| Alguém com o cartão certo, mas agindo de forma estranha, precisa mostrar um documento | Tentativa fora do padrão: **segundo fator exigido**          |
| Uma pessoa testando centenas de cartões seguidos é barrada                            | _Credential stuffing_: **bloqueado**                         |
| A equipe de segurança recebe um relatório curto do que aconteceu                      | **Resumo por IA** do incidente para os administradores       |

### Por que isso importa?

A maioria das invasões de conta não quebra senhas: ela **reaproveita senhas vazadas de outros sites**. Conferir só a senha não distingue o dono de quem tem uma cópia roubada. Olhar o contexto de cada tentativa distingue.

---

## 🧭 O que já existe

**Etapa 5: login e sessões.** O `POST /auth/sign-in` confere a senha sem revelar quais e-mails existem, registra cada tentativa e abre uma sessão no servidor, guardada no Valkey e entregue ao navegador num cookie `__Host-`. O `GET /auth/session` consulta essa sessão e o `POST /auth/sign-out` a encerra no servidor. O `GET /auth/sessions` lista todas as sessões ativas (aparelho, IP, último uso), e o `DELETE /auth/sessions/:id` ou o `DELETE /auth/sessions` encerram uma delas ou todas as outras.

**Etapa 6: limite de tentativas.** As tentativas de login são limitadas por IP e por conta, e com mais rigor por IP enquanto durar um pico de falhas no serviço, com contadores no Valkey compartilhados por todas as instâncias da API. Uma tentativa barrada recebe `429` com `Retry-After` e fica registrada em `login_events`. Com o Valkey fora do ar, o login responde `503` em vez de pular o limite.

| Área                 | O que está pronto                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo             | npm workspaces (`apps/*`, `packages/*`, `tools/*`) com um único lockfile                                                                                                                                                                                                                                                                                            |
| TypeScript           | Configuração base estrita compartilhada por todos os workspaces; TypeScript 7 (compilador nativo)                                                                                                                                                                                                                                                                   |
| `apps/api`           | NestJS 12 sobre Fastify (ESM nativo): `GET /health` (liveness) e `GET /health/ready` (readiness: 503 quando o banco ou o Valkey não respondem, sem vazar detalhes), configuração validada com Zod na inicialização (`DATABASE_URL`, `VALKEY_URL` e `APP_ORIGIN` obrigatórias, URLs nunca exibidas), cabeçalhos de segurança em toda resposta, desligamento gracioso |
| Login e sessões      | `POST /auth/sign-in`, `GET /auth/session`, `POST /auth/sign-out`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `DELETE /auth/sessions`; detalhes em [Segurança da sessão](#-segurança-da-sessão)                                                                                                                                                              |
| Limite de tentativas | Por IP, por conta e em picos de falhas; detalhes em [Limite de tentativas](#-limite-de-tentativas)                                                                                                                                                                                                                                                                  |
| Cadastro             | `POST /auth/sign-up`; detalhes em [Segurança do cadastro](#-segurança-do-cadastro)                                                                                                                                                                                                                                                                                  |
| `packages/shared`    | Pacote isomórfico: o compilador **rejeita** qualquer API exclusiva do Node.js ou do navegador                                                                                                                                                                                                                                                                       |
| Infraestrutura local | Docker Compose com PostgreSQL 18 e Valkey 9: imagens fixadas pelo digest, portas só em `127.0.0.1`, health checks, as duas senhas montadas como secrets do Compose (fora da lista de processos e do `docker inspect`)                                                                                                                                               |
| Banco de dados       | Prisma ORM 7 (sem o query engine em Rust) com `users`, `password_credentials` e `login_events`; chaves UUIDv7 geradas pelo PostgreSQL 18; constraints `CHECK` que recusam e-mails não normalizados e qualquer valor que não seja um hash Argon2id; migrações SQL versionadas e revisadas                                                                            |
| Qualidade de código  | Biome como linter e formatador                                                                                                                                                                                                                                                                                                                                      |
| Testes               | Vitest, com os testes escritos antes do código; testes de integração num PostgreSQL 18 e num Valkey 9 descartáveis, criados pelo Testcontainers, com o banco migrado como em produção; uma versão falsa e local da API Pwned Passwords, para nenhum teste sair para a internet; e um smoke test que sobe o build compilado                                          |
| Proteções locais     | Ganchos do pre-commit: varredura de segredos com gitleaks, detecção de chave privada, validação de JSON/YAML, Biome                                                                                                                                                                                                                                                 |
| CI                   | GitHub Actions: `Typecheck and lint` (com `npm audit --omit=dev`), `Secret scan` (histórico completo) e `Tests` (testes, build, smoke test e verificação dos visuais gerados)                                                                                                                                                                                       |
| Identidade visual    | `tools/brand`: banner e diagrama animados gerados a partir de tokens de design, em inglês e português, com suporte a movimento reduzido                                                                                                                                                                                                                             |

### 🍪 Segurança da sessão

| Decisão                                                                                                        | Por quê                                                                                                   |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Token aleatório e opaco (32 bytes); o Valkey guarda só o SHA-256 dele                                          | Não há nada no token para decodificar ou forjar, e uma cópia dos dados do Valkey não vira nenhuma sessão  |
| Cookie `__Host-` com `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` e sem `Domain`                          | Preso a esta origem exata, fora do alcance de scripts e não enviado em requisições vindas de outros sites |
| 30 minutos de inatividade e 8 horas no máximo, controlados pelo servidor                                       | Uma sessão esquecida ou roubada expira sozinha; o cookie não tem prazo próprio                            |
| O logout apaga a sessão no servidor                                                                            | Um token copiado para de funcionar na hora, e não só o cookie do navegador                                |
| Cookie de sessão enviado duas vezes é recusado                                                                 | Bloqueia o _cookie tossing_, em que um cookie plantado prende a vítima na sessão do atacante              |
| `403` para requisições que alteram estado vindas de outra origem (`Origin`, depois `Sec-Fetch-Site`)           | Uma segunda barreira contra CSRF além do `SameSite`, aplicada a toda rota por padrão, inclusive o logout  |
| Mesmo `401` e o mesmo trabalho do Argon2id para um e-mail inexistente                                          | O login não revela, nem pela resposta nem pelo tempo, quais e-mails têm conta                             |
| Cada sessão tem um ID público aleatório, sem relação com o token                                               | A lista pode ser exibida e usada sem expor nada que abra uma sessão                                       |
| No máximo 10 sessões por usuário; um login além disso encerra a mais antiga                                    | Quem tem a senha não consegue acumular sessões                                                            |
| Um ID que não é do usuário recebe o mesmo `404` de um ID inexistente                                           | A API não revela quais IDs de sessão existem                                                              |
| IP e User-Agent ficam guardados só enquanto a sessão existe (no máximo 8 horas)                                | Dado pessoal com finalidade clara, a segurança da conta, e o menor tempo de guarda que a atende (LGPD)    |
| Toda tentativa registrada em `login_events` (IP, User-Agent, resultado: sucesso, falha ou barrada pelo limite) | A matéria-prima do motor de risco (Etapa 8)                                                               |

### 🚦 Limite de tentativas

| Decisão                                                                                                           | Por quê                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Contadores de janela deslizante no Valkey, conferidos e atualizados por um único script Lua                       | Atômico entre todas as instâncias da API, sem a rajada na virada de uma janela fixa                                                                                      |
| 20 tentativas de login por minuto por IP                                                                          | Freia a adivinhação a partir de um endereço                                                                                                                              |
| 5 falhas a cada 15 minutos por conta, com a chave no SHA-256 do e-mail                                            | Freia a adivinhação de uma conta a partir de muitos endereços; o Valkey não guarda lista de e-mails, e um e-mail inexistente conta igual, então o limite não revela nada |
| Mais de 100 falhas por minuto no serviço ligam o modo de defesa: 5 tentativas por IP por minuto e um aviso no log | Muitas contas falhando ao mesmo tempo é a assinatura do _credential stuffing_                                                                                            |
| `429` temporário com `Retry-After`, nunca um bloqueio permanente                                                  | Um bloqueio permanente deixaria qualquer um travar qualquer conta errando de propósito                                                                                   |
| Limites conferidos antes da senha; a tentativa barrada fica registrada como `RATE_LIMITED`                        | Uma tentativa barrada não gasta Argon2id nem busca a conta, e o motor de risco continua vendo                                                                            |
| Fail closed: `503` quando o Valkey não responde                                                                   | Derrubar o Valkey não pode abrir caminho para tentativas ilimitadas                                                                                                      |
| O horário da janela vem do relógio da API                                                                         | O limitador é testado com um relógio falso; em produção, as instâncias mantêm o relógio sincronizado (NTP)                                                               |
| Limite conhecido: o IP é o do vizinho direto da API                                                               | Atrás de um proxy, todos os clientes teriam o mesmo IP; a configuração de proxies confiáveis vem na Etapa 12                                                             |

### 🔑 Segurança do cadastro

| Decisão                                                             | Por quê                                                                                                                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15 a 128 caracteres, contados em code points Unicode depois do NFKC | O NIST SP 800-63B-4 exige 15 quando a senha é o único fator; o teto limita o custo do hash; a normalização faz o mesmo texto, digitado em qualquer teclado, virar a mesma senha |
| Verificação de senha vazada com k-anonimato (Pwned Passwords)       | Só os 5 primeiros caracteres de um SHA-1 saem do servidor, e o `Add-Padding` esconde o tamanho da resposta                                                                      |
| Fail closed: `503` quando a verificação não pode ser feita          | Nenhuma conta nasce sem a verificação; a página de login de um Wi-Fi público nunca é lida como "não vazada"                                                                     |
| Argon2id do `node:crypto`, custo da OWASP (19 MiB, t=2, p=1)        | Hash que exige memória, sem dependência, conferido com o vetor de teste da RFC 9106; o custo fica gravado em cada hash PHC e pode subir depois                                  |
| Mesmo `202` e o mesmo trabalho para um e-mail já cadastrado         | O cadastro não revela, nem pela resposta nem pelo tempo, quais e-mails têm conta                                                                                                |
| Comparação do hash em tempo constante                               | O tempo de resposta não revela quantos bytes de um hash coincidiram                                                                                                             |

### 🔐 Proteção da cadeia de suprimentos

| Decisão                                                         | Por quê                                                                                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Actions fixadas pelo SHA do commit                              | Uma tag pode ser movida para código malicioso; um commit, não                                                                  |
| Imagens de contêiner fixadas por tag e digest                   | Uma tag pode ser republicada com outro conteúdo; um digest identifica uma única imagem exata                                   |
| `overrides` escopados para dependências transitivas vulneráveis | A correção atinge só o pacote que precisa dela, sem atualizar a árvore inteira                                                 |
| `npm audit --omit=dev` no CI                                    | Uma dependência de produção vulnerável derruba o build; alertas só de desenvolvimento são avaliados e documentados caso a caso |
| `permissions: {}` e tokens só de leitura por job                | Uma action comprometida recebe um token que não consegue escrever no repositório                                               |
| `ignore-scripts=true`                                           | Dependências não executam scripts de instalação, porta de entrada comum de malware                                             |
| `save-exact=true` e `npm ci`                                    | O código que roda é exatamente o que está no `package-lock.json`                                                               |
| Dependabot com _cooldown_ de 7 dias                             | Versões novas esperam uma semana, a janela em que pacotes comprometidos costumam ser descobertos                               |
| Sem cache de dependências no CI                                 | Elimina um caminho de _cache poisoning_ entre pull requests e a `main`                                                         |
| Commits assinados e `main` protegida                            | Toda mudança chega por pull request revisado, com autoria verificada                                                           |

---

## 🧱 Arquitetura

> [!IMPORTANT]
> **Parte planejada.** O diagrama marca o que já está pronto: a API, o PostgreSQL e o Valkey. Cada outra parte mostra a etapa do roadmap que a entrega.

![Arquitetura do sentinel-auth: um painel do admin em React chama a API NestJS, que guarda contas e eventos de login no PostgreSQL, sessões e limites de taxa no Valkey, e pede uma nota a um motor de risco (regras mais um modelo de ML). Um analista com LLM resume os incidentes fora do caminho do login. A API, o PostgreSQL e o Valkey estão prontos; cada outra parte mostra a etapa do roadmap que a entrega.](assets/architecture.pt-BR.svg)

A detecção de ameaças funciona em três camadas:

| Camada                         | O que faz                                                                                                           | Por que foi construída assim                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Regras                         | Sinais determinísticos: dispositivo novo, viagem impossível, velocidade de falhas, padrões de _credential stuffing_ | Rápidas, explicáveis e testáveis                                                                                                 |
| Modelo de anomalia (ML)        | Isolation Forest treinado com dados sintéticos, exportado em ONNX e executado dentro do Node.js                     | Pega padrões que as regras não previram                                                                                          |
| Analista de incidentes com LLM | Resume incidentes para os administradores                                                                           | Fica **fora** do caminho do login: latência, custo e injeção de prompt por campos controlados pelo atacante, como o `User-Agent` |

---

## 📍 Roadmap

| Etapa | Escopo                                                                                        | Status                                                                                                                      |
| ----- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1     | Setup do monorepo e higiene do repositório                                                    | ✅ ([#2](https://github.com/ADSLustosa/sentinel-auth/pull/2), [#3](https://github.com/ADSLustosa/sentinel-auth/pull/3))     |
| 2     | Docker Compose (PostgreSQL, Valkey), esqueleto do NestJS, health check, configuração validada | ✅ ([#8](https://github.com/ADSLustosa/sentinel-auth/pull/8))                                                               |
| 3     | Schema do banco com Prisma                                                                    | ✅ ([#12](https://github.com/ADSLustosa/sentinel-auth/pull/12))                                                             |
| 4     | Cadastro com Argon2id e verificação de senha vazada (_k-anonymity_)                           | ✅ ([#19](https://github.com/ADSLustosa/sentinel-auth/pull/19))                                                             |
| 5     | Login, sessões no Valkey, cookies `__Host-`, listagem e revogação de sessões                  | ✅ ([#21](https://github.com/ADSLustosa/sentinel-auth/pull/21), [#24](https://github.com/ADSLustosa/sentinel-auth/pull/24)) |
| 6     | Rate limit distribuído e defesa contra _credential stuffing_                                  | ✅ ([#26](https://github.com/ADSLustosa/sentinel-auth/pull/26))                                                             |
| 7     | MFA: TOTP com códigos de recuperação, depois passkeys (WebAuthn)                              | Planejado                                                                                                                   |
| 8     | Motor de risco v1: regras, nota de risco e autenticação _step-up_                             | Planejado                                                                                                                   |
| 9     | Motor de risco v2: modelo de anomalia (ONNX) com métricas de avaliação                        | Planejado                                                                                                                   |
| 10    | Analista de incidentes com LLM e defesas contra injeção de prompt                             | Planejado                                                                                                                   |
| 11    | Console de segurança em React                                                                 | Planejado                                                                                                                   |
| 12    | Testes ponta a ponta, observabilidade, changelog e release `v1.0.0`                           | Planejado                                                                                                                   |

---

## 🚀 Como começar

**Requisitos:** Node.js 26 (npm 11 ou mais recente), [pre-commit](https://pre-commit.com/) e Docker com Compose. O Docker precisa estar rodando para o `npm test`: os testes de integração sobem o próprio PostgreSQL e o próprio Valkey.

```bash
git clone https://github.com/ADSLustosa/sentinel-auth.git
cd sentinel-auth
nvm use            # Node 26, lido do .nvmrc
npm ci             # versões exatas do package-lock.json
pre-commit install # varredura de segredos e verificações antes de cada commit
```

**Rodar a API localmente:**

```bash
cp .env.example .env && chmod 600 .env   # segredos locais, ignorados pelo Git
# senhas aleatórias, cada uma gravada na sua variável e na sua URL
pg_password="$(openssl rand -hex 24)"
valkey_password="$(openssl rand -hex 24)"
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=${pg_password}/" .env
sed -i "/^DATABASE_URL=/s/:change-me@/:${pg_password}@/" .env
sed -i "s/^VALKEY_PASSWORD=.*/VALKEY_PASSWORD=${valkey_password}/" .env
sed -i "/^VALKEY_URL=/s/:change-me@/:${valkey_password}@/" .env
unset pg_password valkey_password
docker compose up -d --wait              # PostgreSQL e Valkey, só em 127.0.0.1
npm run db:migrate --workspace apps/api  # aplica as migrações do banco
npm run build --workspace apps/api
npm start --workspace apps/api           # http://127.0.0.1:3000/health/ready
```

As portas 5432 ou 6379 já estão em uso? Defina `POSTGRES_PORT` e `VALKEY_PORT` no `.env`, e as mesmas portas na `DATABASE_URL` e na `VALKEY_URL`. A `APP_ORIGIN` é a origem do front-end autorizado a mandar requisições que alteram estado (por padrão, o servidor de desenvolvimento do Vite).

| Comando                                   | O que faz                                                                                                                                           |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`                       | Verifica os tipos de todos os workspaces                                                                                                            |
| `npm run lint`                            | Verifica lint e formatação (somente leitura)                                                                                                        |
| `npm run lint:fix`                        | Aplica as correções seguras de lint e formatação                                                                                                    |
| `npm test`                                | Roda os testes de todos os workspaces (com o Docker rodando)                                                                                        |
| `npm run smoke:api`                       | Sobe a API compilada e confere os health checks, o cadastro, a checagem de Origin, o login sem Valkey, as rotas de sessão e o desligamento gracioso |
| `npm run db:migrate --workspace apps/api` | Aplica as migrações do banco (`prisma migrate deploy`)                                                                                              |
| `npm run brand`                           | Regenera os visuais do README em `assets/`                                                                                                          |

---

## 📄 Licença

[MIT](LICENSE) © ADSLustosa
