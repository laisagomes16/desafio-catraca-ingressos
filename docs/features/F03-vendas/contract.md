# F03 — Contrato

## Pré-requisitos
- Docker. Avaliado na `main` após o merge da wave 2. F03 não tem rotas próprias: os itens usam os testes automatizados
  (rodados nos gates, com `GATEWAY_DELAY_SCALE=0.01`) e inspeção do código para a faixa de atraso do modo padrão.
- Para ver só os testes da feature: `docker compose -f docker-compose.test.yml run --rm tests node --test test/f03-sales.test.ts` e depois
  `docker compose -f docker-compose.test.yml down -v`.

## Itens
- **F03-C1 — Compra nasce pendente, com código e preço vigente, sem esperar o gateway (R06, R09)**: teste `F03-AC1` passa: `purchaseTicket` retorna
  em < 1 s mesmo para cartão 0003 em escala 1, com `status='pending'`, `code` de 8 caracteres `[A-Z2-9]`, `id` `tkt_…`, `priceCents` = preço do evento.
- **F03-C2 — Pendente ocupa vaga (R05)**: teste `F03-AC2` passa: com lotação 2 e 1 pendente, `availableSeats` = 1; com evento cancelado = 0.
- **F03-C3 — Tabela do gateway (R08)**: teste `F03-AC3` passa: para cada final (0001, 0002, 0003, 0004, 9999) resultado e faixa de atraso
  em escala 1 (2000–5000 / 30000–40000 ms), e escala 0.01 divide os atrasos. `grep -n gatewayDelayScale src/config.ts` mostra padrão 1.
- **F03-C4 — Aprovação confirma; recusa libera vaga (R08)**: teste `F03-AC4` passa: 0001 → `confirmed`; 0002 → `declined` e `availableSeats` volta.
- **F03-C5 — Cartão inválido não cria ingresso**: teste `F03-AC5` passa: `cardNumber` `123`, 17 dígitos, com letras → `invalid_request` e nenhuma linha nova em `tickets`.
- **F03-C6 — Lotação sob concorrência (R07)**: teste `F03-AC6` passa: 5 rodadas, cada uma em evento novo de lotação 5, com 30 `purchaseTicket` simultâneos
  → exatamente 5 sucessos e 25 `sold_out`, e no banco 5 ingressos.
- **F03-C7 — Evento indisponível (R02)**: teste `F03-AC7` passa: evento inexistente, `draft` e `cancelled` → `event_not_available`; ordem dos erros:
  `invalid_request` vem antes de `event_not_available`, que vem antes de `sold_out`.
- **F03-C8 — Cancelamento de ingressos e resposta tardia (R11)**: teste `F03-AC8` passa: `cancelEventTickets` muda confirmado → `refunded` e pendente → `cancelled`;
  depois que o `gateway_respond_at` do pendente vence e o worker roda, ele continua `cancelled`.
- **F03-C9 — CF-02 (F03←F01)**: teste `CF-02` passa: ingresso gravado na tabela `tickets` do schema de F01 com `id` `tkt_` + 10 caracteres e
  1000 códigos gerados são distintos e casam `^[A-Z2-9]{8}$`.
- **F03-C10 — CF-03 (F02↔F03)**: teste `CF-03` em `test/cf03-capacity.test.ts` passa (compras pendentes de F03 bloqueiam a redução de lotação de F02; aumento reflete em `availableSeats`).
- **F03-C11 — Gates**: `bash scripts/gates.sh` → `GATES: OK`.

## Mapeamento
| Critério | Itens |
|----------|-------|
| F03-AC1 | F03-C1 |
| F03-AC2 | F03-C2 |
| F03-AC3 | F03-C3 |
| F03-AC4 | F03-C4 |
| F03-AC5 | F03-C5 |
| F03-AC6 | F03-C6 |
| F03-AC7 | F03-C7 |
| F03-AC8 | F03-C8 |
| CF-02 | F03-C9 |
| CF-03 | F03-C10 |
