import { afterEach, expect, test } from "bun:test";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarLoja, ErroRegra, ESTOQUE_MINIMO_PADRAO } from "../src/loja";

const caminhos: string[] = [];
let contador = 0;

async function novaLoja() {
  contador += 1;
  const caminho = join(
    tmpdir(),
    `bun-loja-${process.pid}-${Date.now()}-${contador}.json`,
  );
  caminhos.push(caminho);
  const loja = criarLoja(caminho);
  await loja.carregar();
  return { loja, caminho };
}

afterEach(async () => {
  for (const caminho of caminhos.splice(0)) {
    await rm(caminho, { force: true }).catch(() => {});
  }
});

async function esperaErro(promessa: Promise<unknown>, status: number) {
  try {
    await promessa;
  } catch (e) {
    expect(e).toBeInstanceOf(ErroRegra);
    expect((e as ErroRegra).status).toBe(status);
    return;
  }
  throw new Error(`esperava ErroRegra com status ${status}`);
}

function esperaErroSync(fn: () => unknown, status: number) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ErroRegra);
    expect((e as ErroRegra).status).toBe(status);
    return;
  }
  throw new Error(`esperava ErroRegra com status ${status}`);
}

test("criar e buscar item com defaults", async () => {
  const { loja } = await novaLoja();
  const item = await loja.criar({
    nome: "Arroz 5kg",
    categoria: "graos",
    precoCentavos: 2599,
    estoque: 10,
    unidade: "pacote",
    validade: "2027-01-31",
  });
  expect(item.id).toBe(1);
  expect(item.precoCentavos).toBe(2599);
  expect(loja.buscar(1).nome).toBe("Arroz 5kg");

  const simples = await loja.criar({ nome: "Feijao", precoCentavos: 899 });
  expect(simples.categoria).toBe("geral");
  expect(simples.unidade).toBe("un");
  expect(simples.estoque).toBe(0);
  expect(simples.validade).toBeNull();
});

test("validacoes de criar", async () => {
  const { loja } = await novaLoja();
  await esperaErro(loja.criar({ nome: " ", precoCentavos: 100 }), 422);
  await esperaErro(loja.criar({ nome: "X" }), 422);
  await esperaErro(loja.criar({ nome: "X", precoCentavos: -1 }), 422);
  await esperaErro(loja.criar({ nome: "X", precoCentavos: 10.5 }), 422);
  await esperaErro(loja.criar({ nome: "X", precoCentavos: 100, estoque: -2 }), 422);
  await esperaErro(loja.criar({ nome: "X", precoCentavos: 100, validade: "invalid-data" }), 422);
  esperaErroSync(() => loja.buscar(999), 404);
});

test("listar com filtros, atualizar e remover", async () => {
  const { loja } = await novaLoja();
  const arroz = await loja.criar({ nome: "Arroz", categoria: "graos", precoCentavos: 2599, estoque: 10 });
  await loja.criar({ nome: "Leite", categoria: "laticinios", precoCentavos: 549, estoque: 20 });

  expect(loja.listar().length).toBe(2);
  expect(loja.listar({ categoria: "graos" }).length).toBe(1);
  expect(loja.listar({ busca: "lei" }).length).toBe(1);
  expect(loja.listar({ busca: "ARR" }).length).toBe(1);

  const atualizado = await loja.atualizar(arroz.id, { estoque: 7, precoCentavos: 2399 });
  expect(atualizado.estoque).toBe(7);
  expect(atualizado.precoCentavos).toBe(2399);
  await esperaErro(loja.atualizar(arroz.id, { precoCentavos: -5 }), 422);
  await esperaErro(loja.atualizar(999, { estoque: 1 }), 404);

  await loja.remover(arroz.id);
  expect(loja.listar().length).toBe(1);
  await esperaErro(loja.remover(arroz.id), 404);
});

test("resumir soma em centavos", async () => {
  const { loja } = await novaLoja();
  await loja.criar({ nome: "Arroz", categoria: "graos", precoCentavos: 2599, estoque: 10 });
  await loja.criar({ nome: "Feijao", categoria: "graos", precoCentavos: 899, estoque: 0 });
  await loja.criar({ nome: "Leite", categoria: "laticinios", precoCentavos: 549, estoque: 20 });

  const resumo = loja.resumir();
  expect(resumo.totalItens).toBe(3);
  expect(resumo.totalUnidades).toBe(30);
  expect(resumo.valorTotalCentavos).toBe(2599 * 10 + 549 * 20);
  expect(resumo.itensSemEstoque).toBe(1);
  expect(resumo.porCategoria.graos.itens).toBe(2);
  expect(resumo.porCategoria.graos.valorCentavos).toBe(2599 * 10);
  expect(resumo.porCategoria.laticinios.unidades).toBe(20);
});

test("persistencia em arquivo temporario", async () => {
  const { loja, caminho } = await novaLoja();
  const item = await loja.criar({ nome: "Cafe", categoria: "bebidas", precoCentavos: 1899, estoque: 5 });

  const recarregada = criarLoja(caminho);
  await recarregada.carregar();
  expect(recarregada.buscar(item.id).nome).toBe("Cafe");
  expect(recarregada.resumir().totalItens).toBe(1);

  await recarregada.atualizar(item.id, { estoque: 3 });
  const terceira = criarLoja(caminho);
  await terceira.carregar();
  expect(terceira.buscar(item.id).estoque).toBe(3);
});

test("estoqueMinimo padrao global e configuravel por item", async () => {
  const { loja } = await novaLoja();

  const padrao = await loja.criar({ nome: "Arroz", precoCentavos: 2599, estoque: 10 });
  expect(ESTOQUE_MINIMO_PADRAO).toBe(5);
  expect(padrao.estoqueMinimo).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(loja.buscar(padrao.id).estoqueMinimo).toBe(5);
  expect(loja.listar()[0].estoqueMinimo).toBe(5);

  const customizado = await loja.criar({
    nome: "Leite",
    precoCentavos: 549,
    estoque: 10,
    estoqueMinimo: 2,
  });
  expect(customizado.estoqueMinimo).toBe(2);

  const atualizado = await loja.atualizar(customizado.id, { estoqueMinimo: 8 });
  expect(atualizado.estoqueMinimo).toBe(8);
  expect(loja.buscar(customizado.id).estoqueMinimo).toBe(8);

  // 0 e um limite proprio valido: so alerta quando o estoque tambem e 0.
  const zerado = await loja.atualizar(customizado.id, { estoqueMinimo: 0 });
  expect(zerado.estoqueMinimo).toBe(0);

  // Omitir no PUT mantem o limite; null remove o proprio e volta ao padrao.
  const mantido = await loja.atualizar(padrao.id, { estoque: 3 });
  expect(mantido.estoqueMinimo).toBe(5);
  const removido = await loja.atualizar(customizado.id, { estoqueMinimo: null });
  expect(removido.estoqueMinimo).toBe(ESTOQUE_MINIMO_PADRAO);
});

test("validacao de estoqueMinimo e de limite retorna 400", async () => {
  const { loja } = await novaLoja();
  await esperaErro(loja.criar({ nome: "X", precoCentavos: 100, estoqueMinimo: -1 }), 400);
  await esperaErro(loja.criar({ nome: "X", precoCentavos: 100, estoqueMinimo: 1.5 }), 400);
  await esperaErro(loja.criar({ nome: "X", precoCentavos: 100, estoqueMinimo: "3" }), 400);

  const item = await loja.criar({ nome: "Arroz", precoCentavos: 2599, estoqueMinimo: 3 });
  await esperaErro(loja.atualizar(item.id, { estoqueMinimo: -1 }), 400);
  await esperaErro(loja.atualizar(item.id, { estoqueMinimo: 2.5 }), 400);
  // A edicao invalida nao altera o limite ja cadastrado.
  expect(loja.buscar(item.id).estoqueMinimo).toBe(3);

  esperaErroSync(() => loja.listarAlertas("abc"), 400);
  esperaErroSync(() => loja.listarAlertas(""), 400);
  esperaErroSync(() => loja.listarAlertas(-1), 400);
  esperaErroSync(() => loja.listarAlertas(1.5), 400);
});

test("alertas usam padrao global e minimo por item, com deficit e ordenacao", async () => {
  const { loja } = await novaLoja();
  const arroz = await loja.criar({ nome: "Arroz", precoCentavos: 2599, estoque: 3 });
  const feijao = await loja.criar({ nome: "Feijao", precoCentavos: 899, estoque: 0, estoqueMinimo: 0 });
  const leite = await loja.criar({ nome: "Leite", precoCentavos: 549, estoque: 7, estoqueMinimo: 10 });
  await loja.criar({ nome: "Cafe", precoCentavos: 1899, estoque: 10 });
  await loja.criar({ nome: "Acucar", precoCentavos: 399, estoque: 3, estoqueMinimo: 2 });
  const sal = await loja.criar({ nome: "Sal", precoCentavos: 199, estoque: 3 });

  const resultado = loja.listarAlertas();
  expect(resultado.total).toBe(4);
  // Estoque ascendente; empate (arroz/sal com 3) desempatado por id ascendente.
  expect(resultado.alertas.map((a) => a.id)).toEqual([feijao.id, arroz.id, sal.id, leite.id]);

  const [alertaFeijao, alertaArroz, , alertaLeite] = resultado.alertas;
  expect(alertaFeijao.estoque).toBe(0);
  expect(alertaFeijao.estoqueMinimo).toBe(0);
  expect(alertaFeijao.limiteUsado).toBe(0);
  expect(alertaFeijao.deficit).toBe(0);

  expect(alertaArroz.estoqueMinimo).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(alertaArroz.limiteUsado).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(alertaArroz.deficit).toBe(5 - 3);

  expect(alertaLeite.estoqueMinimo).toBe(10);
  expect(alertaLeite.limiteUsado).toBe(10);
  expect(alertaLeite.deficit).toBe(10 - 7);
});

test("alertas respeitam filtro limite sem sobrescrever minimo por item", async () => {
  const { loja } = await novaLoja();
  await loja.criar({ nome: "Arroz", precoCentavos: 2599, estoque: 3 });
  const leite = await loja.criar({ nome: "Leite", precoCentavos: 549, estoque: 7, estoqueMinimo: 10 });
  const feijao = await loja.criar({ nome: "Feijao", precoCentavos: 899, estoque: 2 });
  const sal = await loja.criar({ nome: "Sal", precoCentavos: 199, estoque: 0, estoqueMinimo: 0 });
  await loja.criar({ nome: "Acucar", precoCentavos: 399, estoque: 2, estoqueMinimo: 1 });

  expect(loja.listarAlertas().total).toBe(4);

  const porNumero = loja.listarAlertas(2);
  expect(porNumero.total).toBe(3);
  expect(porNumero.alertas.map((a) => a.id)).toEqual([sal.id, feijao.id, leite.id]);
  // Sem limite proprio: usa o limite global informado.
  expect(porNumero.alertas[1].estoqueMinimo).toBe(2);
  expect(porNumero.alertas[1].limiteUsado).toBe(2);
  expect(porNumero.alertas[1].deficit).toBe(0);
  // Com limite proprio: o limite global nao sobrescreve a configuracao do item.
  expect(porNumero.alertas[2].estoqueMinimo).toBe(10);
  expect(porNumero.alertas[2].limiteUsado).toBe(10);
  expect(porNumero.alertas[2].deficit).toBe(3);

  // A query string chega como texto e deve se comportar igual ao numero.
  const porTexto = loja.listarAlertas("2");
  expect(porTexto.total).toBe(porNumero.total);
  expect(porTexto.alertas.map((a) => a.id)).toEqual(porNumero.alertas.map((a) => a.id));
});

test("resumo inclui contador e lista resumida de alertas", async () => {
  const { loja } = await novaLoja();
  await loja.criar({ nome: "Arroz", categoria: "graos", precoCentavos: 2599, estoque: 3 });
  await loja.criar({ nome: "Leite", categoria: "laticinios", precoCentavos: 549, estoque: 7, estoqueMinimo: 10 });
  await loja.criar({ nome: "Cafe", categoria: "bebidas", precoCentavos: 1899, estoque: 10 });

  const resumo = loja.resumir();
  expect(resumo.totalItens).toBe(3);
  expect(resumo.alertasEstoqueBaixo).toBe(2);
  expect(resumo.alertas.length).toBe(2);
  expect(resumo.alertas[0].nome).toBe("Arroz");
  expect(resumo.alertas[0].estoqueMinimo).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(resumo.alertas[0].deficit).toBe(2);
  expect(resumo.alertas[1].nome).toBe("Leite");
  expect(resumo.alertas[1].deficit).toBe(3);
});

test("item legado sem estoqueMinimo usa limite global sem quebrar persistencia", async () => {
  const { caminho } = await novaLoja();
  await writeFile(
    caminho,
    JSON.stringify({
      itens: [
        {
          id: 10,
          nome: "Antigo",
          categoria: "graos",
          precoCentavos: 100,
          estoque: 4,
          unidade: "un",
          validade: null,
        },
        {
          id: 11,
          nome: "Legado configurado",
          categoria: "graos",
          precoCentavos: 100,
          estoque: 9,
          unidade: "un",
          validade: null,
          estoqueMinimo: 2,
        },
      ],
      seq: 12,
    }),
  );

  const loja = criarLoja(caminho);
  await loja.carregar();
  expect(loja.listar().length).toBe(2);
  expect(loja.buscar(10).estoqueMinimo).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(loja.buscar(11).estoqueMinimo).toBe(2);

  const alertas = loja.listarAlertas();
  expect(alertas.total).toBe(1);
  expect(alertas.alertas[0].id).toBe(10);
  expect(alertas.alertas[0].limiteUsado).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(alertas.alertas[0].deficit).toBe(1);
  // Legado sem campo nao tem limite proprio implicito: ?limite= tambem vale para ele.
  expect(loja.listarAlertas(3).total).toBe(0);
  expect(loja.listarAlertas(4).total).toBe(1);

  await loja.criar({ nome: "Novo", precoCentavos: 200, estoque: 1 });
  const recarregada = criarLoja(caminho);
  await recarregada.carregar();
  expect(recarregada.resumir().totalItens).toBe(3);
  expect(recarregada.buscar(10).nome).toBe("Antigo");
  expect(recarregada.buscar(10).estoqueMinimo).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(recarregada.buscar(11).estoqueMinimo).toBe(2);

  // Formato antigo em array puro tambem carrega com o limite padrao.
  const segunda = await novaLoja();
  await writeFile(
    segunda.caminho,
    JSON.stringify([
      {
        id: 1,
        nome: "Antigo em array",
        categoria: "geral",
        precoCentavos: 100,
        estoque: 1,
        unidade: "un",
        validade: null,
      },
    ]),
  );
  const lojaEmArray = criarLoja(segunda.caminho);
  await lojaEmArray.carregar();
  expect(lojaEmArray.buscar(1).estoqueMinimo).toBe(ESTOQUE_MINIMO_PADRAO);
  expect(lojaEmArray.listarAlertas().alertas[0].deficit).toBe(4);
});
