# Protocolo de avaliação

Quem implementou uma feature não a avalia (viés de autoavaliação). A avaliação é feita por um **agente novo, de contexto vazio**
(subagente do Claude Code sem histórico da implementação), que recebe apenas este protocolo, o commit e o caminho da feature.

## Entrada do avaliador

- Commit a avaliar (SHA) e branch ou `main`.
- `docs/features/<FNN>/contract.md` (o que verificar) e `docs/prd.md` (critérios citados no mapeamento).

## Passos

1. `git checkout <sha>` (ou confirme que `git rev-parse HEAD` é o SHA pedido).
2. Rode os pré-requisitos do contrato (normalmente `bash scripts/down.sh --volumes && bash scripts/up.sh`).
3. Para **cada item** do contrato, execute a verificação descrita (comando, requisição HTTP, teste) e guarde a evidência
   literal: saída do comando, status e corpo HTTP, trecho do HTML. Não aceite a palavra do implementador nem a do relatório anterior.
4. Confira o mapeamento: todo critério da feature no PRD (e todo CF mapeado) aponta para itens que você verificou.
5. Escreva um relatório **novo** em `docs/features/<FNN>/reports/<AAAA-MM-DD-HHMM>-<sha7>.md` com o modelo abaixo e faça um commit
   só com ele (`eval(<fnn>): relatório <sha7>`). Nunca edite um relatório já commitado: uma reavaliação gera outro arquivo.
6. Se algum item reprovar, o veredito geral é REPROVADO; a feature volta para correção e depois para nova avaliação.

## Modelo de relatório

```markdown
# Avaliação <FNN> — <nome>

- Data: <ISO 8601>
- Commit avaliado: <sha completo> (branch <x>)
- Ferramenta e modelo: Claude Code, subagente avaliador de contexto limpo, modelo <id>
- Contrato: docs/features/<FNN>/contract.md

## Veredito geral: APROVADO | REPROVADO

## Itens
### <ID do item> — <título>
- Veredito: APROVADO | REPROVADO
- Evidência:
  ```
  <comando executado>
  <saída relevante>
  ```

## Mapeamento conferido
<lista critério → itens, com OK/faltando>

## Observações
```
