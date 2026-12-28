# F01 — Contrato

## Pré-requisitos de ambiente
- Linux/macOS/Windows com Git Bash, Docker (Compose v2), Git, curl. Porta 3000 livre.
- `bash scripts/down.sh --volumes` (estado limpo) e depois `bash scripts/up.sh`.
- Variáveis: `WEB=http://localhost:3000`.

## Itens verificáveis

- **F01-C1 — Subida em um comando**: em estado limpo, `bash scripts/up.sh` termina com exit 0 e
  `curl -s -o /dev/null -w '%{http_code}' $WEB/` → `200`.
- **F01-C2 — Seed carregada**: `curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -X POST -d 'email=organizador.a@catraca.dev&password=catraca123' $WEB/login`
  → `303 …/org`; idem `organizador.b@catraca.dev`; `participante@catraca.dev` → `303 …/`.
- **F01-C3 — Derrubar encerra tudo**: `bash scripts/down.sh`; `curl -s -m 3 $WEB/` falha (sem resposta) e
  `docker ps --filter label=com.docker.compose.project=catraca -q` e `… project=catraca-gates -q` vazios.
- **F01-C4 — Subir de novo**: `bash scripts/up.sh` após o down → exit 0; F01-C2 continua valendo (seed idempotente).
- **F01-C5 — Gates**: `bash scripts/gates.sh` → exit 0, imprime `GATES: OK`, e a saída lista testes `✔` (typecheck + `node:test`).
- **F01-C6 — Cadastro de participante**: `curl -c j -X POST -d 'name=Ana&email=ana.<ts>@example.com&password=segredo1' $WEB/signup` → 303;
  `curl -b j $WEB/` contém `Ana` e `Meus ingressos`; repetir o cadastro com o mesmo e-mail → 409 com `já está cadastrado`.
- **F01-C7 — Login inválido e logout**: login com senha errada → 401; `curl -b j -X POST $WEB/logout` → 303 e
  depois `curl -b j $WEB/` não contém `Meus ingressos`.
- **F01-C8 — /org bloqueado para visitante e participante (R13)**: `curl -s -o /dev/null -w '%{http_code}' $WEB/org` → `302` (para `/login`);
  com cookie do participante da seed → `403`; `POST $WEB/org/events` com cookie do participante → `403`.
- **F01-C9 — Sem chave de pagamento**: `grep -riE 'stripe|pagar|secret_key|PAYMENT_KEY' docker-compose.yml src` não encontra
  configuração de chave; o produto sobe com F01-C1 sem nenhuma variável definida.
- **F01-C10 — AGENTS.md e CLAUDE.md**: `AGENTS.md` contém `scripts/up.sh`, `scripts/down.sh`, `scripts/gates.sh` e a seção
  `Mapa dos artefatos`; `CLAUDE.md` referencia `AGENTS.md`.

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|----------------|-------|
| F01-AC1 | F01-C1, F01-C2 |
| F01-AC2 | F01-C4 |
| F01-AC3 | F01-C3 |
| F01-AC4 | F01-C5 |
| F01-AC5 | F01-C6, F01-C7 |
| F01-AC6 | F01-C2 |
| F01-AC7 | F01-C8 |
| F01-AC8 | F01-C9, F01-C10 |

Critérios cross-feature de que F01 é provedora (CF-01, CF-02, CF-04, CF-08, CF-12) são verificados nos contratos das
features consumidoras (F02, F03, F04, F05, F06).
