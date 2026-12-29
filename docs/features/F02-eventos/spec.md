# F02 — Gestão de eventos (spec)

PRD: §3 F02. Wave 2 (paralela a F03). Consome de F01: schema, auth (`requireRole`, guarda de `/org`), layout, `occupiedSeats`, seed.
Regras: R01, R02, R03, R04, R11 (parte de edição), R13.

## Arquivos
- `src/features/events/repo.ts` — acesso a dados de eventos (interface pública abaixo).
- `src/features/events/routes.ts` — `eventsPlugin` (substitui o stub).
- `src/features/events/management.ts` — página de gestão + registro de seções (ponto de extensão para F06).
- `test/f02-events.test.ts`.
Não editar arquivos de F03 (`src/features/sales/*`).

## Interface pública (consumida por F04, F05, F06)
```ts
// repo.ts
export interface EventRecord {
  id: string; organizerId: string; name: string; startsAt: Date; venue: string;
  capacity: number; priceCents: number; status: 'draft' | 'published' | 'cancelled';
  createdAt: Date; publishedAt: Date | null; cancelledAt: Date | null;
}
export function mapEvent(row: any): EventRecord;                                   // snake_case → EventRecord
export async function getEvent(db: Queryable, id: string): Promise<EventRecord | null>;
export async function getOwnedEvent(db: Queryable, organizerId: string, id: string): Promise<EventRecord | null>; // null se de outro organizador
export async function listPublishedEvents(db: Queryable): Promise<EventRecord[]>;  // status='published', ordem starts_at
export async function listOrganizerEvents(db: Queryable, organizerId: string): Promise<EventRecord[]>;

// management.ts
export type ManagementSection = (event: EventRecord, req: FastifyRequest) => Promise<SafeHtml>;
export function registerManagementSection(section: ManagementSection): void;      // F06 registra check-in, painel, cancelar
export async function renderManagementPage(req: FastifyRequest, reply: FastifyReply, event: EventRecord,
  opts?: { flash?: string; error?: string; status?: number }): Promise<FastifyReply>;
```
`flash` é exibido em `<p class="message" id="flash">…</p>` no topo da página; `error` em `<p class="error">`.

## Rotas (todas exigem organizador — guarda global de F01 — e posse do evento)
| Método | Rota | Comportamento |
|--------|------|---------------|
| GET | `/org` | Lista só os eventos do organizador logado (nome, data, status em português, link para gestão) + link "Novo evento". |
| GET | `/org/events/new` | Formulário: `name`, `startsAt` (datetime-local, -03:00), `venue`, `capacity`, `price` (reais, ex. `100,00`). |
| POST | `/org/events` | Cria como `draft`. Sucesso → 303 para `/org/events/:id`. Erro → 422 com o formulário e `<p class="error">`. |
| GET | `/org/events/:id` | Página de gestão (R04): dados, status, formulário de edição e botão Publicar (se rascunho), depois as seções registradas. |
| POST | `/org/events/:id` | Edita os mesmos campos. Erros → 422 na página de gestão. |
| POST | `/org/events/:id/publish` | `draft` → `published`. Outro status → 422 "Só eventos em rascunho podem ser publicados". |

Evento inexistente **ou de outro organizador** → **404** com página "Evento não encontrado", sem nenhum dado do evento (R13).

## Validação (R01, R03)
- `name` e `venue` obrigatórios (trim). `capacity`: inteiro ≥ 1 (`/^\d+$/`). `price`: `parseBRLToCents` > 0.
- `startsAt`: `parseLocalDateTime`; precisa ser **> agora** ao criar e ao editar. Mensagem: "A data de início precisa estar no futuro".
- Edição usa `withTx` + `SELECT … FROM events WHERE id=$1 FOR UPDATE` (mesmo lock da compra em F03) e
  `occupiedSeats(tx, id)`: se `capacity < ocupadas` → 422 "A lotação não pode ser menor que as vagas ocupadas (N)".
- Mudança de preço só altera `events.price_cents`; ingressos guardam o próprio `price_cents` (gravado por F03) — R03.
- Evento `cancelled`: a página não mostra formulário de edição nem Publicar; POST de edição/publicação → 422 "Evento cancelado não pode ser editado" (R11).
- `updated_at = now()` em toda edição.

## Página de gestão (layout)
`<h1>{nome}</h1>`, status (`rascunho|publicado|cancelado`), data (`formatDisplayDate`), local, lotação, preço (`formatBRL`),
formulário de edição (valores atuais; `formatInputDate`), botão Publicar, e em seguida cada `ManagementSection` registrada, em ordem.

## Decisões de implementação (registradas durante a implementação)
- Edição com sucesso → **303** para `/org/events/:id` (PRG), igual à publicação. Criação idem.
- Ordem das verificações em `POST /org/events/:id` e `/publish`, todas dentro de `withTx` após `SELECT … FOR UPDATE`:
  posse (404) → cancelado (422 "Evento cancelado não pode ser editado") → validação do formulário / status ≠ rascunho (422) → `occupiedSeats` (422).
- Em erro de edição a página de gestão é reexibida (422) com os valores atuais do evento no formulário.
- `parseEventForm(body, now?)` (validação pura) e os helpers do formulário (`eventFormFields`, `rawEventForm`, `rawFromEvent`, `sendNotFound`,
  constantes `MSG_*`) ficam em `management.ts`, exportados como extras; não fazem parte da interface pública obrigatória.
- `EventRecord.status` usa o tipo `EventStatus` de `src/lib.ts` (idêntico a `'draft' | 'published' | 'cancelled'`).
- Nenhum arquivo compartilhado foi alterado (só `src/features/events/*`, `test/f02-events.test.ts` e esta spec).

## Ajuste pós-teste na interface (Chrome)
No teste manual pelo navegador, depois de um POST na página de gestão (edição com erro, check-in de F06) o Chrome mantinha a
rolagem e a mensagem do topo (`#flash` / `.error`) ficava fora da tela. `renderManagementPage` passa a incluir, só quando há
`flash` ou `error`, um script de uma linha que desliga a restauração de rolagem e volta ao topo. Sem mensagem, nada muda.
