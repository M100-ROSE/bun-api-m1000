// Loja de estoque de alimentos: logica pura + persistencia JSON via Bun.file/Bun.write.
// Dinheiro sempre em centavos inteiros (precoCentavos).

export class ErroRegra extends Error {
  status: number;
  constructor(mensagem: string, status = 422) {
    super(mensagem);
    this.status = status;
  }
}

// Limite global padrao de estoque baixo, usado por itens sem estoqueMinimo
// proprio (inclusive itens legados persistidos antes do campo existir).
export const ESTOQUE_MINIMO_PADRAO = 5;

export interface Item {
  id: number;
  nome: string;
  categoria: string;
  precoCentavos: number;
  estoque: number;
  // Opcional apenas no armazenamento: ausente significa "usar o limite
  // global". Nas respostas (criar/buscar/listar/atualizar) o campo vem
  // sempre preenchido com o valor efetivo (proprio ou ESTOQUE_MINIMO_PADRAO).
  estoqueMinimo?: number;
  unidade: string;
  validade: string | null;
}

export interface NovoItem {
  nome?: unknown;
  categoria?: unknown;
  precoCentavos?: unknown;
  estoque?: unknown;
  estoqueMinimo?: unknown;
  unidade?: unknown;
  validade?: unknown;
}

export interface FiltrosItens {
  categoria?: string;
  busca?: string;
}

export interface AlertaEstoque {
  id: number;
  nome: string;
  categoria: string;
  unidade: string;
  estoque: number;
  // Limite efetivo aplicado a este item (proprio, ?limite= ou padrao).
  estoqueMinimo: number;
  limiteUsado: number;
  deficit: number;
}

export interface ResultadoAlertas {
  total: number;
  alertas: AlertaEstoque[];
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

// Valor ja armazenado valido (ou undefined quando ausente/legado/invalido).
function estoqueMinimoArmazenado(valor: unknown): number | undefined {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 ? valor : undefined;
}

// Entrada do cliente: opcional (undefined/null = sem limite proprio).
// Diferente dos demais campos numericos, valores invalidos aqui retornam
// 400, conforme o contrato de estoqueMinimo.
function estoqueMinimoDeEntrada(valor: unknown): number | undefined {
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor !== "number" || !Number.isInteger(valor) || valor < 0) {
    throw new ErroRegra("estoqueMinimo deve ser inteiro maior ou igual a zero", 400);
  }
  return valor;
}

// Limite global opcional (?limite=): aceita numero (uso interno/testes) ou
// string numerica vinda da query string. Vazio/invalido = 400.
function limiteGlobalDe(valor: unknown): number | undefined {
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor === "string") {
    const texto = valor.trim();
    if (!/^\d+$/.test(texto)) {
      throw new ErroRegra("limite deve ser inteiro maior ou igual a zero", 400);
    }
    const numero = Number(texto);
    if (!Number.isSafeInteger(numero)) {
      throw new ErroRegra("limite deve ser inteiro maior ou igual a zero", 400);
    }
    return numero;
  }
  if (typeof valor !== "number" || !Number.isInteger(valor) || valor < 0) {
    throw new ErroRegra("limite deve ser inteiro maior ou igual a zero", 400);
  }
  return valor;
}

// Precedencia do limite efetivo: estoqueMinimo proprio do item > limite
// global informado > ESTOQUE_MINIMO_PADRAO.
function estoqueMinimoEfetivo(item: Item, limiteGlobal?: number): number {
  return estoqueMinimoArmazenado(item.estoqueMinimo) ?? limiteGlobal ?? ESTOQUE_MINIMO_PADRAO;
}

function apresentarItem(item: Item): Item {
  return { ...item, estoqueMinimo: estoqueMinimoEfetivo(item) };
}

// Itens legados podem nao ter estoqueMinimo (ou ter valor invalido no
// arquivo): normaliza sem quebrar a carga, mantendo "sem campo" como
// "usar o limite global" em vez de gravar um limite implicito.
function normalizarItemLegado(item: Item): Item {
  return { ...item, estoqueMinimo: estoqueMinimoArmazenado(item.estoqueMinimo) };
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
        this.itensInternos = (dados as Item[]).map(normalizarItemLegado);
        this.seq = this.itensInternos.reduce((m, i) => Math.max(m, i.id || 0), 0) + 1;
      } else if (dados && typeof dados === "object") {
        const obj = dados as { itens?: Item[]; seq?: number };
        this.itensInternos = Array.isArray(obj.itens) ? obj.itens.map(normalizarItemLegado) : [];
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
      .map(apresentarItem);
  }

  buscar(id: number): Item {
    const item = this.itensInternos.find((i) => i.id === id);
    if (!item) throw new ErroRegra("Item nao encontrado", 404);
    return apresentarItem(item);
  }

  async criar(dados: NovoItem): Promise<Item> {
    const item: Item = {
      id: this.seq,
      nome: textoObrigatorio(dados.nome, "Nome e obrigatorio"),
      categoria: categoriaDe(dados.categoria),
      precoCentavos: inteiroNaoNegativo(dados.precoCentavos, -1, "precoCentavos"),
      estoque: inteiroNaoNegativo(dados.estoque, 0, "estoque"),
      estoqueMinimo: estoqueMinimoDeEntrada(dados.estoqueMinimo),
      unidade: unidadeDe(dados.unidade),
      validade: validadeDe(dados.validade),
    };
    if (dados.precoCentavos === undefined || dados.precoCentavos === null) {
      throw new ErroRegra("precoCentavos deve ser inteiro maior ou igual a zero", 422);
    }
    this.seq += 1;
    this.itensInternos.push(item);
    await this.salvar();
    return apresentarItem(item);
  }

  async atualizar(id: number, dados: NovoItem): Promise<Item> {
    const item = this.internoOuErro(id);
    // Valida antes de mutar qualquer campo: estoqueMinimo invalido (400)
    // nao pode deixar a edicao parcialmente aplicada. null remove o limite
    // proprio e volta a usar o limite global/padrao.
    const temEstoqueMinimo = dados.estoqueMinimo !== undefined;
    const novoEstoqueMinimo = temEstoqueMinimo
      ? estoqueMinimoDeEntrada(dados.estoqueMinimo)
      : undefined;
    if (dados.nome !== undefined) item.nome = textoObrigatorio(dados.nome, "Nome e obrigatorio");
    if (dados.categoria !== undefined) item.categoria = categoriaDe(dados.categoria);
    if (dados.precoCentavos !== undefined) {
      item.precoCentavos = inteiroNaoNegativo(dados.precoCentavos, item.precoCentavos, "precoCentavos");
    }
    if (dados.estoque !== undefined) {
      item.estoque = inteiroNaoNegativo(dados.estoque, item.estoque, "estoque");
    }
    if (temEstoqueMinimo) item.estoqueMinimo = novoEstoqueMinimo;
    if (dados.unidade !== undefined) item.unidade = unidadeDe(dados.unidade);
    if (dados.validade !== undefined) item.validade = validadeDe(dados.validade);
    await this.salvar();
    return apresentarItem(item);
  }

  async remover(id: number): Promise<boolean> {
    const item = this.internoOuErro(id);
    this.itensInternos = this.itensInternos.filter((i) => i.id !== item.id);
    await this.salvar();
    return true;
  }

  // Alertas de estoque baixo: itens com estoque <= limite efetivo
  // (estoqueMinimo proprio > limite global opcional > ESTOQUE_MINIMO_PADRAO).
  // Ordena por estoque ascendente, com desempate deterministico por id.
  listarAlertas(limite?: unknown): ResultadoAlertas {
    const limiteGlobal = limiteGlobalDe(limite);
    const alertas = this.itensInternos
      .map((item) => {
        const limiteUsado = estoqueMinimoEfetivo(item, limiteGlobal);
        return {
          id: item.id,
          nome: item.nome,
          categoria: item.categoria,
          unidade: item.unidade,
          estoque: item.estoque,
          estoqueMinimo: limiteUsado,
          limiteUsado,
          deficit: Math.max(0, limiteUsado - item.estoque),
        };
      })
      .filter((alerta) => alerta.estoque <= alerta.estoqueMinimo)
      .sort((a, b) => a.estoque - b.estoque || a.id - b.id);
    return { total: alertas.length, alertas };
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
    // Alertas no resumo usam o limite padrao para itens sem limite proprio
    // (o ?limite= existe apenas em GET /alertas).
    const { alertas } = this.listarAlertas();
    return {
      totalItens: this.itensInternos.length,
      totalUnidades,
      valorTotalCentavos,
      itensSemEstoque,
      alertasEstoqueBaixo: alertas.length,
      alertas,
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
