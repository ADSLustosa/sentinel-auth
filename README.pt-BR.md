<div align="center">

<img src="assets/banner.pt-BR.svg" alt="sentinel-auth: autenticação adaptativa. Cada login recebe uma nota de risco e é liberado, desafiado ou bloqueado em tempo real." width="100%">

<br>

[![Licença](https://img.shields.io/github/license/ADSLustosa/sentinel-auth?style=for-the-badge&label=licen%C3%A7a)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D26%20%3C27-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7%20nativo-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Commits assinados](https://img.shields.io/badge/commits-assinados-6f42c1?style=for-the-badge&logo=git&logoColor=white)
[![CI](https://img.shields.io/github/actions/workflow/status/ADSLustosa/sentinel-auth/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/ADSLustosa/sentinel-auth/actions/workflows/ci.yml)
![Versão](https://img.shields.io/badge/vers%C3%A3o-v1.0.0-2ea44f?style=for-the-badge)

[English](README.md) · **Português**

[Em linguagem simples](#-em-linguagem-simples) ·
[Funcionalidades](#-funcionalidades) ·
[Arquitetura](#-arquitetura) ·
[Segurança](#-desenho-de-segurança) ·
[Como rodar](#-como-rodar) ·
[Documentação](#-documentação)

</div>

---

## 💡 Em linguagem simples

> Para recrutadores, gestores e quem não é da área técnica. A parte técnica começa em [Funcionalidades](#-funcionalidades).

### O que é?

Quando você entra num site, a maioria dos sistemas confere uma coisa só: **a senha está certa?** O sentinel-auth faz também uma segunda pergunta: **esta tentativa parece mesmo ser do dono da conta?**

Senhas vazam o tempo todo, e quem ataca reaproveita essas senhas em outros sites. Uma senha certa já não prova identidade. O sentinel-auth observa o contexto de cada tentativa (o aparelho, a rede, o horário, as falhas recentes) e dá a ela uma nota de risco de 0 a 100. Logins conhecidos passam direto. Os incomuns precisam de uma segunda prova. Ataques são barrados.

![Como o sentinel-auth avalia cada login: a requisição passa por verificações de contexto e por um motor de risco feito de regras e de um modelo de ML, e então é liberada, desafiada com um segundo fator ou bloqueada. Um analista com LLM resume os incidentes fora do caminho do login.](assets/how-it-works.pt-BR.svg)

### Uma analogia

Pense na tela de login como a **entrada de uma agência bancária**:

| Na entrada do banco                                                   | No sentinel-auth                                    |
| --------------------------------------------------------------------- | --------------------------------------------------- |
| Um cliente conhecido, no horário de sempre, entra direto              | Aparelho conhecido e padrão habitual: **liberado**  |
| Alguém com o cartão certo, mas com atitude estranha, mostra documento | Tentativa incomum: **segundo fator obrigatório**    |
| Quem tenta centenas de cartões seguidos é barrado                     | Credential stuffing: **bloqueado**                  |
| A equipe de segurança recebe um relatório curto do que aconteceu      | **Resumo por IA** do incidente para administradores |

### O que o usuário consegue fazer

- Criar uma conta e entrar com uma senha conferida contra vazamentos conhecidos.
- Ligar a **verificação em duas etapas** com um app autenticador e guardar códigos de recuperação de uso único.
- Entrar com uma **passkey** (digital, rosto ou PIN do aparelho), que sites falsos não conseguem usar.
- Ver todos os aparelhos conectados e desconectar qualquer um deles.
- Ver o próprio histórico de logins, com o risco de cada tentativa e o motivo.

### O que a equipe de segurança consegue fazer

- Acompanhar todos os logins de todas as contas num painel ao vivo.
- Revisar **incidentes**: logins bloqueados, tentativas incomuns e códigos de verificação errados, agrupados por conta.
- Pedir a um **analista com IA** um resumo curto do incidente, com a causa provável e as ações sugeridas.

### Por que isso importa?

A maioria das invasões de conta não quebra senhas: ela **reaproveita senhas vazadas de outros sites**. Conferir só a senha não diferencia o dono de quem tem uma cópia roubada. Observar o contexto de cada tentativa diferencia, e as passkeys, resistentes a phishing, tiram a senha da jogada.

---

## ✨ Funcionalidades

| Área                       | O que está pronto                                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cadastro                   | Hash Argon2id, 15 a 128 caracteres após normalização NFKC, consulta de senha vazada com k-anonimato, mesma resposta para e-mail já cadastrado                           |
| Login e sessões            | Sessões opacas no servidor (Valkey), cookies `__Host-`, prazos de inatividade e total, lista de aparelhos e logout remoto, no máximo 10 sessões por usuário             |
| Verificação em duas etapas | TOTP (RFC 6238) com segredo cifrado, códigos de uso único, 10 códigos de recuperação guardados como resumo criptográfico, desafio curto entre a senha e o código        |
| Passkeys                   | Cadastro WebAuthn e login sem senha com verificação do usuário, credenciais descobríveis e conferência do contador de assinaturas                                       |
| Limite de tentativas       | Janelas deslizantes no Valkey por IP, por conta e no serviço inteiro, com modo de defesa em ondas de credential stuffing; fail closed quando o Valkey cai               |
| Motor de risco, camada 1   | Regras explicáveis: aparelho novo, rede nova, falhas recentes, onda de ataque; nota de 0 a 100 com motivos legíveis e três decisões (liberar, pedir step-up, bloquear)  |
| Motor de risco, camada 2   | Modelo de anomalia Isolation Forest treinado com dados sintéticos, exportado em ONNX e executado dentro da API, conferido por SHA-256 na subida                         |
| Motor de risco, camada 3   | Analista de incidentes com LLM (Claude API), fora do caminho do login, com entrada pseudonimizada, dados marcados como não confiáveis e resposta validada por schema    |
| Painel de segurança        | Aplicação React para usuários (segurança da conta, aparelhos, atividade) e administradores (incidentes, painel ao vivo, resumos por IA)                                 |
| Operação                   | Health checks, ID de requisição, métricas Prometheus protegidas por token, lista de proxies confiáveis, desligamento gracioso, comando `admin:grant`                    |
| Qualidade                  | Testes escritos antes do código: unidade, integração (PostgreSQL 18 e Valkey 9 reais via Testcontainers), smoke test do build compilado e E2E com Playwright            |
| Cadeia de suprimentos      | Actions e imagens fixadas, versões exatas, carência de 7 dias, auditoria das dependências de produção no CI, varredura de segredos, commits assinados, `main` protegida |

---

## 🧱 Arquitetura

![Arquitetura do sentinel-auth: um painel React chama a API NestJS, que guarda contas e eventos de login no PostgreSQL, sessões e limites no Valkey, e pede uma nota a um motor de risco (regras mais um modelo de ML). Um analista com LLM resume incidentes fora do caminho do login.](assets/architecture.pt-BR.svg)

| Componente    | Tecnologia                                                    | Responsabilidade                                                       |
| ------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `apps/api`    | NestJS 12 sobre Fastify, TypeScript 7, Prisma 7, Zod 4        | Autenticação, sessões, motor de risco, API administrativa              |
| `apps/web`    | React 19, Vite 8                                              | Painel de segurança para usuários e administradores                    |
| `ml/`         | Python, scikit-learn, skl2onnx                                | Treino, avaliação e exportação em ONNX do modelo de anomalia           |
| PostgreSQL 18 | Chaves UUIDv7, constraints `CHECK`, migrações SQL versionadas | Contas, credenciais, eventos de login, aparelhos, incidentes           |
| Valkey 9      | Scripts Lua, `MULTI`, chaves com prazo                        | Sessões, contadores do limite de tentativas, desafios de curta duração |
| Claude API    | Messages API, chamada só com `ANTHROPIC_API_KEY` definida     | Resumos de incidentes para administradores                             |

### Como um login é decidido

1. Os **limites de tentativas** são conferidos antes de qualquer trabalho com a senha: por IP, por conta e no serviço inteiro.
2. A **senha** é conferida com Argon2id. Um e-mail inexistente custa o mesmo tempo que um existente.
3. O **motor de risco** dá a nota: primeiro as regras, depois o modelo de anomalia, quando a conta tem histórico.
4. A **decisão** segue a nota: abaixo de 30 libera, de 30 a 69 pede step-up, 70 ou mais bloqueia. O bloqueio responde exatamente como uma senha errada, então nunca confirma que a senha estava certa.
5. Contas com **verificação em duas etapas** sempre passam pelo desafio do segundo fator. Toda tentativa, com nota, motivos e decisão, fica registrada em `login_events`.

O desenho completo, com fluxos de dados e fronteiras de confiança, está em [docs/architecture.md](docs/architecture.md).

---

## 🔐 Desenho de segurança

| Ameaça                                      | Controle                                                                                                                      |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Senhas reaproveitadas de outros vazamentos  | Consulta de senha vazada no cadastro (k-anonimato), motor de risco, verificação em duas etapas, passkeys                      |
| Força bruta e credential stuffing           | Janelas deslizantes por IP, por conta e globais; modo de defesa; respostas genéricas; as falhas alimentam o motor de risco    |
| Enumeração de contas                        | Mesma resposta e o mesmo trabalho de Argon2id para e-mails existentes e inexistentes, no cadastro e no login                  |
| Roubo e fixação de sessão                   | Tokens opacos guardados como SHA-256, cookies `__Host-` com `HttpOnly`, `Secure`, `SameSite=Strict`, sessão nova a cada login |
| CSRF                                        | `SameSite=Strict` mais a checagem de `Origin` e `Sec-Fetch-Site` em toda rota que altera estado                               |
| Phishing                                    | Passkeys presas à origem do site; códigos TOTP de uso único                                                                   |
| Sessão roubada mudando a segurança da conta | Senha de novo (e um segundo fator) antes de mexer no MFA ou nas passkeys; as outras sessões caem a cada mudança               |
| Vazamento do banco de dados                 | Hashes Argon2id, resumos criptográficos para tokens e códigos de recuperação, segredos TOTP cifrados com AES-256-GCM          |
| Injeção de prompt por campos da requisição  | Analista fora do caminho do login, entrada pseudonimizada e limpa, marcada como não confiável, schema JSON na resposta        |
| Modelo de ML adulterado                     | SHA-256 do arquivo ONNX conferido contra o contrato antes de carregar; as regras continuam valendo sem o modelo               |
| IP do cliente forjado                       | `X-Forwarded-For` aceito só dos proxies listados em `TRUST_PROXY`                                                             |

Cada linha tem testes por trás. O modelo de ameaças, os riscos residuais e as notas de LGPD estão em [docs/security.md](docs/security.md). Para relatar uma vulnerabilidade, veja o [SECURITY.md](SECURITY.md).

---

## 🤖 O modelo de anomalia

A segunda camada do motor de risco é um **Isolation Forest** treinado só com logins legítimos: ele aprende como é o normal e aponta o que foge disso. Sete features descrevem cada tentativa: distância da hora habitual, aparelho novo, rede nova, falhas recentes, onda de ataque, tempo desde o último sucesso e redes usadas nas últimas 24 horas.

| Métrica (conjunto de teste sintético) | Valor  |
| ------------------------------------- | ------ |
| ROC-AUC                               | 0,9976 |
| PR-AUC                                | 0,9912 |
| Precisão com nota ≥ 0,5               | 0,9712 |
| Recall com nota ≥ 0,5                 | 0,9440 |
| Falsos positivos com nota ≥ 0,5       | 0,0056 |

Os números medem o modelo contra cenários simulados, não contra tráfego real. O treino é reprodutível (semente fixa, versões fixadas, os mesmos bytes), e um teste de paridade prova que o Node reproduz as notas calculadas em Python. Detalhes em [ml/REPORT.md](ml/REPORT.md).

---

## 🚀 Como rodar

**Requisitos:** Node.js 26 (npm 11 ou mais novo), Docker com Compose e [pre-commit](https://pre-commit.com/). O Docker precisa estar rodando para o `npm test`: os testes de integração sobem o próprio PostgreSQL e o próprio Valkey.

```bash
git clone https://github.com/ADSLustosa/sentinel-auth.git
cd sentinel-auth
nvm use            # Node 26, lido do .nvmrc
npm ci             # versões exatas do package-lock.json
pre-commit install # varredura de segredos e verificações antes de cada commit
```

**Rodar a API e o painel localmente:**

```bash
cp .env.example .env && chmod 600 .env   # segredos locais, ignorados pelo Git
# senhas e chave aleatórias, cada uma gravada onde é usada
pg_password="$(openssl rand -hex 24)"
valkey_password="$(openssl rand -hex 24)"
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=${pg_password}/" .env
sed -i "/^DATABASE_URL=/s/:change-me@/:${pg_password}@/" .env
sed -i "s/^VALKEY_PASSWORD=.*/VALKEY_PASSWORD=${valkey_password}/" .env
sed -i "/^VALKEY_URL=/s/:change-me@/:${valkey_password}@/" .env
sed -i "s|^MFA_ENCRYPTION_KEY=.*|MFA_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
unset pg_password valkey_password
docker compose up -d --wait              # PostgreSQL e Valkey, só em 127.0.0.1
npm run db:migrate --workspace apps/api  # aplica as migrações do banco
npm run build --workspace apps/api
npm start --workspace apps/api           # API em http://127.0.0.1:3000
npm run dev --workspace apps/web         # painel em http://localhost:5173
```

Para abrir o painel de segurança, crie uma conta, ligue a verificação em duas etapas e promova a conta:

```bash
npm run admin:grant --workspace apps/api -- voce@example.com
```

| Comando                                    | O que faz                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| `npm run typecheck`                        | Confere os tipos de todos os workspaces                                        |
| `npm run lint`                             | Lint e conferência de formatação (só leitura)                                  |
| `npm test`                                 | Testes de unidade e integração de todos os workspaces (com o Docker rodando)   |
| `npm run smoke:api`                        | Sobe a API compilada e confere cada família de rotas e o desligamento gracioso |
| `npm run e2e --workspace apps/web`         | Testes E2E com Playwright (veja [docs/operations.md](docs/operations.md))      |
| `npm run db:migrate --workspace apps/api`  | Aplica as migrações do banco                                                   |
| `npm run admin:grant --workspace apps/api` | Dá o papel de administrador a uma conta existente                              |
| `npm run brand`                            | Gera de novo os visuais do README em `assets/`                                 |

---

## 📚 Documentação

A documentação técnica em `docs/` está em inglês, o idioma de trabalho das equipes de engenharia.

| Documento                                    | Conteúdo                                                              |
| -------------------------------------------- | --------------------------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md) | Componentes, fluxo do login, modelo de dados, fronteiras de confiança |
| [docs/security.md](docs/security.md)         | Modelo de ameaças, controles, riscos residuais, dados pessoais (LGPD) |
| [docs/api.md](docs/api.md)                   | Todas as rotas, com requisição, resposta e códigos de erro            |
| [docs/operations.md](docs/operations.md)     | Configuração, implantação atrás de proxy, chaves, métricas, testes    |
| [ml/REPORT.md](ml/REPORT.md)                 | Avaliação do modelo de anomalia                                       |
| [CHANGELOG.md](CHANGELOG.md)                 | Histórico de versões                                                  |

### Como foi construído

O projeto foi entregue em doze etapas revisadas, cada uma num pull request com os testes escritos antes do código:

| Etapa | Escopo                                                                            | Pull requests                                                                                                          |
| ----- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1     | Monorepo e higiene do repositório                                                 | [#2](https://github.com/ADSLustosa/sentinel-auth/pull/2), [#3](https://github.com/ADSLustosa/sentinel-auth/pull/3)     |
| 2     | Docker Compose, esqueleto NestJS, health checks, configuração validada            | [#8](https://github.com/ADSLustosa/sentinel-auth/pull/8)                                                               |
| 3     | Schema do banco com Prisma                                                        | [#12](https://github.com/ADSLustosa/sentinel-auth/pull/12)                                                             |
| 4     | Cadastro com Argon2id e consulta de senha vazada                                  | [#19](https://github.com/ADSLustosa/sentinel-auth/pull/19)                                                             |
| 5     | Login, sessões, cookies `__Host-`, listar e revogar sessões                       | [#21](https://github.com/ADSLustosa/sentinel-auth/pull/21), [#24](https://github.com/ADSLustosa/sentinel-auth/pull/24) |
| 6     | Limite de tentativas distribuído e defesa contra credential stuffing              | [#26](https://github.com/ADSLustosa/sentinel-auth/pull/26)                                                             |
| 7     | Verificação em duas etapas (TOTP, códigos de recuperação) e passkeys              | [#33](https://github.com/ADSLustosa/sentinel-auth/pull/33)                                                             |
| 8     | Motor de risco v1: regras, nota de risco, memória de aparelhos, step-up           | [#34](https://github.com/ADSLustosa/sentinel-auth/pull/34)                                                             |
| 9     | Motor de risco v2: modelo de anomalia em ONNX com métricas de avaliação           | [#35](https://github.com/ADSLustosa/sentinel-auth/pull/35)                                                             |
| 10    | Papéis de administrador, incidentes e o analista com LLM                          | [#36](https://github.com/ADSLustosa/sentinel-auth/pull/36)                                                             |
| 11    | Painel de segurança em React                                                      | [#37](https://github.com/ADSLustosa/sentinel-auth/pull/37)                                                             |
| 12    | Testes E2E, observabilidade, proxies confiáveis, documentação e a versão `v1.0.0` | [#39](https://github.com/ADSLustosa/sentinel-auth/pull/39)                                                             |

---

## 📄 Licença

[MIT](LICENSE) © ADSLustosa
