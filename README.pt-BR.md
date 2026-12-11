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
[Arquitetura planejada](#-arquitetura-planejada) ·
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

**Etapa 1: a fundação do monorepo.** Ainda não há código da aplicação, e isso é proposital: a base vem primeiro, para que cada etapa seguinte já comece tipada, com lint, varredura de segredos e verificação no CI.

| Área                | O que está pronto                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo            | npm workspaces (`apps/*`, `packages/*`) com um único lockfile                                                                           |
| TypeScript          | Configuração base estrita compartilhada por todos os workspaces; TypeScript 7 (compilador nativo)                                       |
| `packages/shared`   | Pacote isomórfico: o compilador **rejeita** qualquer API exclusiva do Node.js ou do navegador                                           |
| Qualidade de código | Biome como linter e formatador                                                                                                          |
| Proteções locais    | Ganchos do pre-commit: varredura de segredos com gitleaks, detecção de chave privada, validação de JSON/YAML, Biome                     |
| CI                  | GitHub Actions: `Typecheck and lint` e `Secret scan` (histórico completo)                                                               |
| Identidade visual   | `tools/brand`: banner e diagrama animados gerados a partir de tokens de design, em inglês e português, com suporte a movimento reduzido |

### 🔐 Proteção da cadeia de suprimentos

| Decisão                                          | Por quê                                                                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Actions fixadas pelo SHA do commit               | Uma tag pode ser movida para código malicioso; um commit, não                                    |
| `permissions: {}` e tokens só de leitura por job | Uma action comprometida recebe um token que não consegue escrever no repositório                 |
| `ignore-scripts=true`                            | Dependências não executam scripts de instalação, porta de entrada comum de malware               |
| `save-exact=true` e `npm ci`                     | O código que roda é exatamente o que está no `package-lock.json`                                 |
| Dependabot com _cooldown_ de 7 dias              | Versões novas esperam uma semana, a janela em que pacotes comprometidos costumam ser descobertos |
| Sem cache de dependências no CI                  | Elimina um caminho de _cache poisoning_ entre pull requests e a `main`                           |
| Commits assinados e `main` protegida             | Toda mudança chega por pull request revisado, com autoria verificada                             |

---

## 🧱 Arquitetura planejada

> [!IMPORTANT]
> **Planejado.** Nada nesta seção existe ainda. É o alvo que o roadmap vai construir.

```mermaid
flowchart LR
  web["apps/web<br/>Console de segurança em React"] --> api["apps/api<br/>NestJS"]
  api --> pg[("PostgreSQL<br/>usuários, credenciais,<br/>eventos de login")]
  api --> redis[("Redis<br/>sessões, limites de taxa")]
  api --> risk["Motor de risco<br/>regras + modelo de anomalia"]
  risk -. "incidentes, fora do caminho do login" .-> llm["Analista de incidentes com LLM"]
```

A detecção de ameaças funciona em três camadas:

| Camada                         | O que faz                                                                                                           | Por que foi construída assim                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Regras                         | Sinais determinísticos: dispositivo novo, viagem impossível, velocidade de falhas, padrões de _credential stuffing_ | Rápidas, explicáveis e testáveis                                                                                                 |
| Modelo de anomalia (ML)        | Isolation Forest treinado com dados sintéticos, exportado em ONNX e executado dentro do Node.js                     | Pega padrões que as regras não previram                                                                                          |
| Analista de incidentes com LLM | Resume incidentes para os administradores                                                                           | Fica **fora** do caminho do login: latência, custo e injeção de prompt por campos controlados pelo atacante, como o `User-Agent` |

---

## 📍 Roadmap

| Etapa | Escopo                                                                                       | Status                                                                                                                  |
| ----- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1     | Setup do monorepo e higiene do repositório                                                   | ✅ ([#2](https://github.com/ADSLustosa/sentinel-auth/pull/2), [#3](https://github.com/ADSLustosa/sentinel-auth/pull/3)) |
| 2     | Docker Compose (PostgreSQL, Redis), esqueleto do NestJS, health check, configuração validada | Planejado                                                                                                               |
| 3     | Schema do banco com Prisma                                                                   | Planejado                                                                                                               |
| 4     | Cadastro com Argon2id e verificação de senha vazada (_k-anonymity_)                          | Planejado                                                                                                               |
| 5     | Login, sessões no Redis, cookies `__Host-`, listagem e revogação de sessões                  | Planejado                                                                                                               |
| 6     | Rate limit distribuído e defesa contra _credential stuffing_                                 | Planejado                                                                                                               |
| 7     | MFA: TOTP com códigos de recuperação, depois passkeys (WebAuthn)                             | Planejado                                                                                                               |
| 8     | Motor de risco v1: regras, nota de risco e autenticação _step-up_                            | Planejado                                                                                                               |
| 9     | Motor de risco v2: modelo de anomalia (ONNX) com métricas de avaliação                       | Planejado                                                                                                               |
| 10    | Analista de incidentes com LLM e defesas contra injeção de prompt                            | Planejado                                                                                                               |
| 11    | Console de segurança em React                                                                | Planejado                                                                                                               |
| 12    | Testes ponta a ponta, observabilidade, changelog e release `v1.0.0`                          | Planejado                                                                                                               |

---

## 🚀 Como começar

**Requisitos:** Node.js 26 (npm 11 ou mais recente) e [pre-commit](https://pre-commit.com/).

```bash
git clone https://github.com/ADSLustosa/sentinel-auth.git
cd sentinel-auth
nvm use            # Node 26, lido do .nvmrc
npm ci             # versões exatas do package-lock.json
pre-commit install # varredura de segredos e verificações antes de cada commit
```

| Comando             | O que faz                                        |
| ------------------- | ------------------------------------------------ |
| `npm run typecheck` | Verifica os tipos de todos os workspaces         |
| `npm run lint`      | Verifica lint e formatação (somente leitura)     |
| `npm run lint:fix`  | Aplica as correções seguras de lint e formatação |
| `npm run brand`     | Regenera os visuais do README em `assets/`       |

---

## 📄 Licença

[MIT](LICENSE) © ADSLustosa
