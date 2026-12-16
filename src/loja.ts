// Loja de estoque de alimentos: logica pura + persistencia JSON via Bun.file/Bun.write.
// Dinheiro sempre em centavos inteiros (precoCentavos).

export class ErroRegra extends Error {
  status: number;
  constructor(mensagem: string, status = 422) {
    super(mensagem);
    this.status = status;
  }
}

export interface Item {
  id: number;
  nome: string;
  categoria: string;
  precoCentavos: number;
  estoque: number;
  unidade: string;
  validade: string | null;
}

export interface NovoItem {
  nome?: unknown;
  categoria?: unknown;
  precoCentavos?: unknown;
  estoque?: unknown;
  unidade?: unknown;
  validade?: unknown;
}

export interface FiltrosItens {
  categoria?: string;
  busca?: string;
}

function textoObrigatorio(valor: unknown, mensagem: string): string {
  if (typeof valor !== "string" || valor.trim() === "") {
    throw new ErroRegra(mensagem, 422);
  }
  return valor.trim();
}

function categoriaDe(valor: unknown): string {
  if (valor === undefined || valor === null) return "geral";
  return textoObrigatorio(valor, "Categoria invalida");
}

function unidadeDe(valor: unknown): string {
  if (valor === undefined || valor === null) return "un";
  return textoObrigatorio(valor, "Unidade invalida");
}

function inteiroNaoNegativo(valor: unknown, padrao: number, campo: string): number {
  if (valor === undefined || valor === null) return padrao;
  if (typeof valor !== "number" || !Number.isInteger(valor) || valor < 0) {
    throw new ErroRegra(`${campo} deve ser inteiro maior ou igual a zero`, 422);
  }
  return valor;
}

function validadeDe(valor: unknown): string | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== "string" || valor.trim() === "") {
    throw new ErroRegra("Validade invalida", 422);
  }
  const texto = valor.trim();
  // Aceita data ISO (YYYY-MM-DD ou datetime) que o Date consiga interpretar.
  if (Number.isNaN(Date.parse(texto))) {
    throw new ErroRegra("Validade invalida", 422);
  }
  return texto;
}

export class Loja {
  private caminho: string | undefined;
  private itensInternos: Item[] = [];
  private seq = 1;

  constructor(caminho?: string) {
    this.caminho = caminho;
  }

  async carregar(): Promise<void> {
    if (!this.caminho) return;
    const arquivo = Bun.file(this.caminho);
    if (!(await arquivo.exists())) return;
    try {
      const dados: unknown = await arquivo.json();
      if (Array.isArray(dados)) {
        this.itensInternos = dados as Item[];
        this.seq = this.itensInternos.reduce((m, i) => Math.max(m, i.id || 0), 0) + 1;
      } else if (dados && typeof dados === "object") {
        const obj = dados as { itens?: Item[]; seq?: number };
        this.itensInternos = Array.isArray(obj.itens) ? obj.itens : [];
        this.seq =
          typeof obj.seq === "number"
            ? obj.seq
            : this.itensInternos.reduce((m, i) => Math.max(m, i.id || 0), 0) + 1;
      }
    } catch {
      this.itensInternos = [];
      this.seq = 1;
    }
  }

  async salvar(): Promise<void> {
    if (!this.caminho) return;
    const conteudo = JSON.stringify({ itens: this.itensInternos, seq: this.seq }, null, 2);
    await Bun.write(this.caminho, conteudo);
  }

  listar(filtros: FiltrosItens = {}): Item[] {
    const categoria = (filtros.categoria ?? "").trim().toLowerCase();
    const busca = (filtros.busca ?? "").trim().toLowerCase();
    return this.itensInternos
      .filter((item) => {
        const catOk = categoria === "" || item.categoria.toLowerCase() === categoria;
        const buscaOk =
          busca === "" ||
          item.nome.toLowerCase().includes(busca) ||
          item.categoria.toLowerCase().includes(busca) ||
          item.unidade.toLowerCase().includes(busca);
        return catOk && buscaOk;
      })
      .sort((a, b) => a.id - b.id)
      .map((i) => ({ ...i }));
  }

  buscar(id: number): Item {
    const item = this.itensInternos.find((i) => i.id === id);
    if (!item) throw new ErroRegra("Item nao encontrado", 404);
    return { ...item };
  }

  async criar(dados: NovoItem): Promise<Item> {
    const item: Item = {
      id: this.seq,
      nome: textoObrigatorio(dados.nome, "Nome e obrigatorio"),
      categoria: categoriaDe(dados.categoria),
      precoCentavos: inteiroNaoNegativo(dados.precoCentavos, -1, "precoCentavos"),
      estoque: inteiroNaoNegativo(dados.estoque, 0, "estoque"),
      unidade: unidadeDe(dados.unidade),
      validade: validadeDe(dados.validade),
    };
    if (dados.precoCentavos === undefined || dados.precoCentavos === null) {
      throw new ErroRegra("precoCentavos deve ser inteiro maior ou igual a zero", 422);
    }
    this.seq += 1;
    this.itensInternos.push(item);
    await this.salvar();
    return { ...item };
  }

  async atualizar(id: number, dados: NovoItem): Promise<Item> {
    const item = this.internoOuErro(id);
    if (dados.nome !== undefined) item.nome = textoObrigatorio(dados.nome, "Nome e obrigatorio");
    if (dados.categoria !== undefined) item.categoria = categoriaDe(dados.categoria);
    if (dados.precoCentavos !== undefined) {
      item.precoCentavos = inteiroNaoNegativo(dados.precoCentavos, item.precoCentavos, "precoCentavos");
    }
    if (dados.estoque !== undefined) {
      item.estoque = inteiroNaoNegativo(dados.estoque, item.estoque, "estoque");
    }
    if (dados.unidade !== undefined) item.unidade = unidadeDe(dados.unidade);
    if (dados.validade !== undefined) item.validade = validadeDe(dados.validade);
    await this.salvar();
    return { ...item };
  }

  async remover(id: number): Promise<boolean> {
    const item = this.internoOuErro(id);
    this.itensInternos = this.itensInternos.filter((i) => i.id !== item.id);
    await this.salvar();
    return true;
  }

  resumir() {
    let totalUnidades = 0;
    let valorTotalCentavos = 0;
    let itensSemEstoque = 0;
    const porCategoria: Record<string, { itens: number; unidades: number; valorCentavos: number }> = {};
    for (const item of this.itensInternos) {
      totalUnidades += item.estoque;
      valorTotalCentavos += item.precoCentavos * item.estoque;
      if (item.estoque === 0) itensSemEstoque += 1;
      const cat = porCategoria[item.categoria] ?? { itens: 0, unidades: 0, valorCentavos: 0 };
      cat.itens += 1;
      cat.unidades += item.estoque;
      cat.valorCentavos += item.precoCentavos * item.estoque;
      porCategoria[item.categoria] = cat;
    }
    return {
      totalItens: this.itensInternos.length,
      totalUnidades,
      valorTotalCentavos,
      itensSemEstoque,
      porCategoria,
    };
  }

  private internoOuErro(id: number): Item {
    const item = this.itensInternos.find((i) => i.id === id);
    if (!item) throw new ErroRegra("Item nao encontrado", 404);
    return item;
  }
}

// Fabrica testavel: criarLoja(caminho?) — com caminho temporario nos testes,
// sem caminho opera so em memoria. Chame `await loja.carregar()` antes de usar
// quando houver persistencia (as mutacoes criar/atualizar/remover ja salvam).
export function criarLoja(caminho?: string): Loja {
  return new Loja(caminho);
}
