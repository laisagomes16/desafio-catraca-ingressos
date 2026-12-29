# Catraca — venda de ingressos

Vitrine pública de eventos, área do participante, área do organizador, API de parceiros e gateway de pagamento simulado (assíncrono).
Construído com Spec-Driven Development por agentes do Claude Code, em waves, com uma avaliação independente de cada feature.

## Como rodar

**Pré-requisitos**: Docker (com Compose v2), Git, Bash (Linux/macOS; no Windows, Git Bash ou WSL). A porta 3000 precisa estar livre.
Node.js no host só é necessário para o `scripts/flow.sh` (opcional). Nenhuma chave de pagamento é necessária.

| Ação | Comando |
|------|---------|
| Subir tudo (build, banco, schema, seed) | `bash scripts/up.sh` |
| Derrubar tudo | `bash scripts/down.sh` (adicione `--volumes` para apagar o banco) |
| Gates (typecheck + testes automatizados) | `bash scripts/gates.sh` |
| Fluxo do avaliador automatizado (com o produto no ar, ~3 min) | `bash scripts/flow.sh` |

Também existem os atalhos `npm run up`, `npm run down` e `npm run gates`.

A subida a partir de um clone limpo não tem outro passo: `git clone … && cd desafio-catraca-ingressos && bash scripts/up.sh`.
Os gates rodam num Postgres descartável, em um projeto compose separado, e não afetam o produto no ar.

## Endereços

- Produto (`$WEB`): **http://localhost:3000**
- API de parceiros (`$API`): **http://localhost:3000** (rotas em `/api/partner/...`)

## Credenciais (seed)

| Papel | E-mail | Senha |
|-------|--------|-------|
| Organizador A | `organizador.a@catraca.dev` | `catraca123` |
| Organizador B | `organizador.b@catraca.dev` | `catraca123` |
| Participante | `participante@catraca.dev` | `catraca123` |

**Chave de parceiro** (`$KEY`, cabeçalho `X-Api-Key`): `catraca-parceiro-demo-2026`

A seed roda em toda subida e é idempotente.

```bash
KEY=catraca-parceiro-demo-2026; API=http://localhost:3000
curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"
```

## Mapa dos artefatos

| Artefato | Onde |
|----------|------|
| PRD (features, provides/consumes, grafo, waves, critérios por feature e cross-feature, rastreabilidade R01–R13, fora de escopo) | [`docs/prd.md`](docs/prd.md) |
| F01 Plataforma base: spec, plano, contrato, relatórios | [`docs/features/F01-plataforma/`](docs/features/F01-plataforma/) |
| F02 Gestão de eventos | [`docs/features/F02-eventos/`](docs/features/F02-eventos/) |
| F03 Motor de vendas e gateway simulado | [`docs/features/F03-vendas/`](docs/features/F03-vendas/) |
| F04 Vitrine e compra do participante | [`docs/features/F04-vitrine/`](docs/features/F04-vitrine/) |
| F05 API de parceiros | [`docs/features/F05-api-parceiros/`](docs/features/F05-api-parceiros/) |
| F06 Operação: check-in, cancelamento e painel | [`docs/features/F06-operacao/`](docs/features/F06-operacao/) |
| Estado do projeto (status e relatório mais recente de cada feature) | [`docs/state.json`](docs/state.json) |
| Protocolo de avaliação independente | [`docs/evaluation-protocol.md`](docs/evaluation-protocol.md) |
| Porta de entrada dos agentes | [`AGENTS.md`](AGENTS.md) (o [`CLAUDE.md`](CLAUDE.md) aponta para ele) |

Cada pasta de feature tem `spec.md`, `plan.md`, `contract.md` e `reports/` (um arquivo por avaliação, nunca editado depois do commit).

### PRs das waves

- Wave 1: [#1 F01](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/1)
- **Wave 2 (paralela)**: [#2 F02](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/2) e [#3 F03](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/3), mais [#4 integração (CF-03)](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/4)
- **Wave 3 (paralela)**: [#5 F04](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/5), [#6 F05](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/6) e [#7 F06](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/7), mais [#8 integração (fluxo do avaliador + README)](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/8)
- Correção pós-teste na interface (Chrome): [#9 F02 — mensagem da página de gestão sempre visível](https://github.com/laisagomes16/desafio-catraca-ingressos/pull/9), reavaliada em `docs/features/F02-eventos/reports/2026-12-29-1146-c720060.md`

## Decisões

### Stack e por quê
- **Node 24 + TypeScript executado direto** (type stripping nativo, sem etapa de build). `tsc --noEmit` é gate. Roda tanto no container quanto no Node LTS da máquina do avaliador.
- **Fastify 5** com HTML renderizado no servidor (template tag com escape automático) e formulários puros, sem JavaScript no front: menos peças, e o brief aceita recarregar a página.
- **PostgreSQL 17**: transações e locks de linha reais são a base da garantia de lotação (R07). Banco e app rodam em Docker Compose, com healthchecks e `up --wait`.
- **Testes com `node:test`** e `fastify.inject`, contra um Postgres real e descartável.

### Como R07 foi garantida sob concorrência
Toda compra roda numa transação que começa com `SELECT … FROM events WHERE id = $1 FOR UPDATE`. Com a linha do evento travada, a transação conta as vagas ocupadas (pendentes + confirmados), decide e faz o INSERT.
Compras concorrentes do mesmo evento ficam serializadas nesse lock, então duas transações não conseguem ver a mesma última vaga.
Cancelamento (F06) e mudança de lotação (F02) pegam o mesmo lock, e por isso nenhuma compra entra no meio deles. Eventos diferentes não se bloqueiam.
**Prova**:
- teste automatizado com 30 compras simultâneas em lotação 5, repetido em 5 eventos novos a cada execução dos gates (F03-AC6);
- o mesmo teste via HTTP na API, em 2 rodadas (F05-AC5);
- a rajada do passo 15 com `xargs -P 30` no `scripts/flow.sh`, rodada várias vezes contra a main.

### Como a resposta assíncrona do gateway foi implementada
A compra nunca espera o gateway. Ao criar o ingresso `pending`, o gateway simulado decide o resultado e o atraso pelo final do cartão (0001–0004 e demais).
O ingresso grava `gateway_outcome` e `gateway_respond_at`, que é o instante em que a resposta "chega".
Um worker no processo do app roda a cada 250 ms e aplica as respostas vencidas com `UPDATE … WHERE status = 'pending' AND gateway_respond_at <= now()`:
- aprovado vira `confirmed`;
- recusado vira `declined` e libera a vaga, porque só pendentes e confirmados ocupam.

O `WHERE status = 'pending'` garante R11: um ingresso já `cancelled` ou `refunded` pelo cancelamento nunca é alterado por uma resposta tardia.
O estado fica no banco, então reiniciar o app não perde respostas.
O cancelamento troca os status dos ingressos na mesma transação que cancela o evento, bem antes do limite de 10 s.
Os atrasos só podem ser escalados pela variável `GATEWAY_DELAY_SCALE`, que os gates usam com 0.01. O modo padrão (`up.sh`) usa sempre escala 1, conforme o brief.

### Como a avaliação foi isolada do implementador
- Cada feature foi implementada por um subagente do Claude Code. Nas waves paralelas, cada um ficou na sua worktree e branch.
- Cada avaliação foi feita por outro subagente, **novo e de contexto vazio**. Ele recebeu só o protocolo ([`docs/evaluation-protocol.md`](docs/evaluation-protocol.md)), o commit e o contrato, sem nenhum histórico da implementação.
- O avaliador sobe o produto, roda cada item do contrato e registra a evidência literal (comando, status HTTP, corpo, saída dos testes). Depois commita um relatório **novo** com data, commit avaliado, ferramenta e modelo.
- Relatórios nunca são editados: uma reavaliação gera outro arquivo.
- As features das waves paralelas foram avaliadas na `main` depois do merge da wave, para que os itens cross-feature usassem as features reais.
- No fim, o fluxo completo do avaliador (`scripts/flow.sh`) rodou na `main` a partir de um clone limpo.
