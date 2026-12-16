import { criarLoja, ErroRegra } from "./src/loja";

const porta = Number(process.env.PORTA || 8080);
const caminho = process.env.DADOS_CAMINHO || "./dados.json";

const loja = criarLoja(caminho);
await loja.carregar();

function json(dados: unknown, status = 200): Response {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function erroResposta(erro: unknown): Response {
  if (erro instanceof ErroRegra) {
    return json({ erro: erro.message }, erro.status);
  }
  console.error("erro interno:", erro);
  return json({ erro: "Erro interno" }, 500);
}

async function lerJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const dados: unknown = await req.json();
    if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
      throw new ErroRegra("JSON invalido", 400);
    }
    return dados as Record<string, unknown>;
  } catch (e) {
    if (e instanceof ErroRegra) throw e;
    throw new ErroRegra("JSON invalido", 400);
  }
}

Bun.serve({
  port: porta,
  fetch: async (req: Request) => {
    const url = new URL(req.url);
    const rota = url.pathname;
    const metodo = req.method.toUpperCase();
    const itemMatch = /^\/itens\/(\d+)$/.exec(rota);
    const rotaConhecida =
      rota === "/saude" ||
      rota === "/resumo" ||
      rota === "/alertas" ||
      rota === "/itens" ||
      itemMatch !== null;

    try {
      if (rota === "/saude") {
        if (metodo !== "GET") throw new ErroRegra("Metodo nao permitido", 405);
        return json({ status: "ok" });
      }

      if (rota === "/resumo") {
        if (metodo !== "GET") throw new ErroRegra("Metodo nao permitido", 405);
        return json(loja.resumir());
      }

      if (rota === "/alertas") {
        if (metodo !== "GET") throw new ErroRegra("Metodo nao permitido", 405);
        return json(loja.listarAlertas(url.searchParams.get("limite") ?? undefined));
      }

      if (rota === "/itens") {
        if (metodo === "GET") {
          return json(
            loja.listar({
              categoria: url.searchParams.get("categoria") ?? undefined,
              busca: url.searchParams.get("busca") ?? undefined,
            }),
          );
        }
        if (metodo === "POST") {
          return json(await loja.criar(await lerJson(req)), 201);
        }
        throw new ErroRegra("Metodo nao permitido", 405);
      }

      if (itemMatch) {
        const id = Number(itemMatch[1]);
        if (metodo === "GET") return json(loja.buscar(id));
        if (metodo === "PUT") return json(await loja.atualizar(id, await lerJson(req)));
        if (metodo === "DELETE") {
          await loja.remover(id);
          return new Response(null, { status: 204 });
        }
        throw new ErroRegra("Metodo nao permitido", 405);
      }

      throw new ErroRegra(
        rotaConhecida ? "Metodo nao permitido" : "Rota nao encontrada",
        rotaConhecida ? 405 : 404,
      );
    } catch (e) {
      return erroResposta(e);
    }
  },
});

console.log(`bun-api-m1000 ouvindo na porta ${porta}`);
