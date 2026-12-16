# bun-api-m1000 — Estoque de alimentos com Bun

API de estoque de alimentos em **Bun + TypeScript**, zero dependências. Usa `Bun.serve` para o HTTP e `Bun.file`/`Bun.write` para persistir em JSON. Preços sempre em **centavos inteiros** (`precoCentavos`).

## Novidades

### Alertas de estoque baixo configuráveis por item

Cada item pode ter um `estoqueMinimo` próprio (inteiro ≥ 0, opcional) em `POST /itens` e `PUT /itens/:id`. Nas respostas de itens (`POST`, `GET /itens`, `GET /itens/:id`, `PUT`) o campo vem sempre preenchido com o limite efetivo do item:

- Com `estoqueMinimo` próprio informado: usa esse valor (inclusive `0`).
- Sem o campo (novo item omitido ou item antigo/legado salvo antes da funcionalidade): usa o limite global padrão **`ESTOQUE_MINIMO_PADRAO = 5`**. Itens legados não são quebrados — continuam carregando normalmente e são apresentados com `estoqueMinimo: 5`.

Semântica do `0`: `estoqueMinimo: 0` significa que o item só entra em alerta quando `estoque` for **0** (`estoque <= 0`), com `deficit: 0`. Não significa "desativar alerta".

No `PUT`, omitir `estoqueMinimo` mantém o valor atual; enviar `estoqueMinimo: null` remove o limite próprio e volta a usar o limite global/padrão.

Novo endpoint `GET /alertas`:

- Aceita `?limite=` global opcional (inteiro ≥ 0), aplicado **somente aos itens sem `estoqueMinimo` próprio** — um limite configurado no item nunca é sobrescrito pelo `?limite=`. Sem `?limite=`, esses itens usam o padrão `5`.
- Retorna apenas itens com `estoque <= estoqueMinimo` efetivo, ordenados por `estoque` ascendente (desempate determinístico por `id` ascendente).
- Cada alerta traz `estoque`, `estoqueMinimo` (limite efetivo aplicado), `limiteUsado` (o mesmo limite efetivo) e `deficit = max(0, estoqueMinimo - estoque)`, além de `id`, `nome`, `categoria` e `unidade`. A resposta inclui `total`.

```json
{
  "total": 2,
  "alertas": [
    { "id": 2, "nome": "Feijao", "categoria": "graos", "unidade": "un", "estoque": 3, "estoqueMinimo": 5, "limiteUsado": 5, "deficit": 2 },
    { "id": 1, "nome": "Arroz 5kg", "categoria": "graos", "unidade": "pacote", "estoque": 7, "estoqueMinimo": 10, "limiteUsado": 10, "deficit": 3 }
  ]
}
```

`GET /resumo` também passou a incluir, de forma aditiva e compatível, `alertasEstoqueBaixo` (contador) e `alertas` (lista no mesmo formato de `GET /alertas`, usando o padrão `5` para itens sem limite próprio; `?limite=` não se aplica ao resumo).

```bash
# Item com limite proprio (alerta com estoque <= 10)
curl -X POST localhost:8080/itens -H 'Content-Type: application/json' \
  -d '{"nome":"Arroz 5kg","categoria":"graos","precoCentavos":2599,"estoque":7,"unidade":"pacote","estoqueMinimo":10}'

# Item sem limite proprio (usa o padrao 5; alerta com estoque <= 5)
curl -X POST localhost:8080/itens -H 'Content-Type: application/json' \
  -d '{"nome":"Feijao","precoCentavos":899,"estoque":3}'

curl localhost:8080/alertas
curl 'localhost:8080/alertas?limite=2'
curl localhost:8080/resumo
```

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
| GET | `/resumo` | Totais, valor em centavos, itens sem estoque, alertas de estoque baixo e `porCategoria` |
| GET | `/alertas?limite=` | `{total, alertas}` — itens com `estoque <= estoqueMinimo` efetivo, por `estoque` ascendente |
| GET | `/itens?categoria=&busca=` | Lista (categoria exata; busca em nome/categoria/unidade) |
| POST | `/itens` | Cria item → 201 |
| GET | `/itens/:id` | Busca um item |
| PUT | `/itens/:id` | Atualiza campos do item |
| DELETE | `/itens/:id` | Remove o item → 204 |

Item: `{id, nome, categoria, precoCentavos, estoque, estoqueMinimo, unidade, validade}` — `validade` é opcional (`null` quando ausente); `categoria` assume `"geral"` e `unidade` assume `"un"` quando omitidas; `estoqueMinimo` é opcional no cadastro/edição e, quando omitido, é apresentado com o limite efetivo (próprio ou padrão `5`).

### Exemplo

```bash
curl -X POST localhost:8080/itens -H 'Content-Type: application/json' \
  -d '{"nome":"Arroz 5kg","categoria":"graos","precoCentavos":2599,"estoque":10,"unidade":"pacote","validade":"2027-01-31"}'
curl localhost:8080/resumo
```

## Regras e erros

Erros retornam `{"erro": "mensagem"}` com status: **400** JSON inválido e `estoqueMinimo`/`limite` inválidos, **404** item/rota não encontrado, **405** método não permitido, **422** regra de negócio.

- `nome` obrigatório; `precoCentavos` e `estoque` inteiros ≥ 0 (preço é obrigatório); `validade`, quando informada, deve ser uma data válida.
- `estoqueMinimo` (POST/PUT) e `limite` (`GET /alertas?limite=`) devem ser inteiros ≥ 0; valores negativos, não inteiros ou não numéricos retornam **400** `{"erro": "estoqueMinimo deve ser inteiro maior ou igual a zero"}` (ou `limite deve ser...` para o parâmetro).

## Estrutura

- `src/loja.ts` — regra de negócio (`criarLoja(caminho?)`, lógica pura) + persistência com `Bun.file`/`Bun.write` (mutações salvam automaticamente)
- `server.ts` — HTTP com `Bun.serve`
- `test/loja.test.ts` — testes com `bun:test` em arquivo temporário
