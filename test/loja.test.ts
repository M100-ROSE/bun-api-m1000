import { afterEach, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarLoja, ErroRegra } from "../src/loja";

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
