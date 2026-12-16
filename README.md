# bun-api-m1000 — Estoque de alimentos com Bun

API de estoque de alimentos em **Bun + TypeScript**, zero dependências. Usa `Bun.serve` para o HTTP e `Bun.file`/`Bun.write` para persistir em JSON. Preços sempre em **centavos inteiros** (`precoCentavos`).

## Como rodar

### Com Docker (recomendado)

```bash
docker compose up --build
```

A imagem roda `bun test` **durante o build**; se um teste falhar, o build falha. Os dados ficam no volume `dados-bun` (container: `/dados/itens.json`).

### Sem Docker

Requer [Bun 1.x](https://bun.sh):

```bash
bun test          # testes (bun:test)
bun run server.ts # sobe em http://localhost:8080  (ou: bun run start)
```

Localmente os dados vão para `./dados.json` (ajustável com `DADOS_CAMINHO`). A porta é ajustável com `PORTA` (padrão 8080).

## Endpoints

| Método | Rota | Descrição |
|---|---|---|
| GET | `/saude` | `{"status":"ok"}` |
| GET | `/resumo` | Totais, valor em centavos, itens sem estoque e `porCategoria` |
| GET | `/itens?categoria=&busca=` | Lista (categoria exata; busca em nome/categoria/unidade) |
| POST | `/itens` | Cria item → 201 |
| GET | `/itens/:id` | Busca um item |
| PUT | `/itens/:id` | Atualiza campos do item |
| DELETE | `/itens/:id` | Remove o item → 204 |

Item: `{id, nome, categoria, precoCentavos, estoque, unidade, validade}` — `validade` é opcional (`null` quando ausente); `categoria` assume `"geral"` e `unidade` assume `"un"` quando omitidas.

### Exemplo

```bash
curl -X POST localhost:8080/itens -H 'Content-Type: application/json' \
  -d '{"nome":"Arroz 5kg","categoria":"graos","precoCentavos":2599,"estoque":10,"unidade":"pacote","validade":"2027-01-31"}'
curl localhost:8080/resumo
```

## Regras e erros

Erros retornam `{"erro": "mensagem"}` com status: **400** JSON inválido, **404** item/rota não encontrado, **405** método não permitido, **422** regra de negócio.

- `nome` obrigatório; `precoCentavos` e `estoque` inteiros ≥ 0 (preço é obrigatório); `validade`, quando informada, deve ser uma data válida.

## Estrutura

- `src/loja.ts` — regra de negócio (`criarLoja(caminho?)`, lógica pura) + persistência com `Bun.file`/`Bun.write` (mutações salvam automaticamente)
- `server.ts` — HTTP com `Bun.serve`
- `test/loja.test.ts` — testes com `bun:test` em arquivo temporário
