# F02 — Plano

1. `repo.ts`: `EventRecord`, `mapEvent`, consultas `getEvent`, `getOwnedEvent`, `listPublishedEvents`, `listOrganizerEvents`.
2. Validação de formulário de evento (função pura `parseEventForm(body) → {ok, values} | {ok:false, error}`), com testes unitários.
3. `management.ts`: registro de seções e `renderManagementPage` (flash/erro/status).
4. `routes.ts`: `/org`, `/org/events/new`, `POST /org/events`, `GET/POST /org/events/:id`, `POST /org/events/:id/publish`, 404 por posse.
5. Edição transacional com `FOR UPDATE` + `occupiedSeats` (R03); bloqueio de edição de cancelado (R11).
6. Testes `test/f02-events.test.ts` cobrindo todos os critérios F02-AC1..8 e CF-01 (tickets inseridos via SQL para R03).
7. `bash scripts/gates.sh` verde; commit; PR `feat/f02-eventos`.
