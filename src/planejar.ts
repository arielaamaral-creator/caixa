// Planejamento: orçado x realizado por categoria, cartões e faturas, reserva (cofrinho) com metas
// de dinheiro guardado, e a lista de metas do mês. Inspirado numa planilha de orçamento pessoal.
import { CATEGORIAS, categoriaValida, categorizar, devolucaoNoMes, parcelaDoMes, type Avulso, type Caixa, type Custo, type Parcelamento } from "./calc";

type Db = { DB: D1Database };
type ParcMes = { id: number; descricao: string; valor: number; n: number; parcelas: number; dia: number | null; pago?: boolean };
type Cartao = { id: number; nome: string; fechamento: number | null; vencimento: number | null; cor: string | null; cor_texto: string | null };
type Reserva = { id: number; data: string; local: string; valor: number; meta_id: number | null; tipo: string | null; banco: string | null; aplicacao: string | null; rendimento: number };
export const TIPOS_RESERVA: Record<string, string> = { cofrinho: "Cofrinho", poupanca: "Poupança", investimento: "Investimento", conta: "Conta", outro: "Outro" };
type Meta = { id: number; nome: string; alvo: number | null };
type MetaMes = { id: number; mes: string; texto: string; feita: number };

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const r2 = (v: number) => Math.round(v * 100) / 100;
const somaV = (xs: { valor: number }[]) => r2(xs.reduce((t, x) => t + x.valor, 0));

export type CartaoDias = { id: number; fechamento: number | null; vencimento: number | null };
export type EntradaFixa = { id: number; descricao: string; valor: number; dia: number | null; inicio: string | null; fim: string | null };

const somarMeses = (m: string, n: number) => {
  const [y, mm] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mm - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

// Em que mês a compra no cartão é paga. A fatura fecha no dia de fechamento (compra no próprio dia já
// vai pra próxima). Sem dia de vencimento: fechamento a partir do dia 20 = paga no mês seguinte.
export function mesDaFatura(data: string, k?: CartaoDias | null): string {
  const mes = data.slice(0, 7);
  if (!k || !k.fechamento) return mes;
  const fecha = Number(data.slice(8, 10)) < k.fechamento ? mes : somarMeses(mes, 1);
  const pagaNoOutroMes = k.vencimento ? k.vencimento <= k.fechamento : k.fechamento >= 20;
  return pagaNoOutroMes ? somarMeses(fecha, 1) : fecha;
}
export function competenciaCom(cartoes: CartaoDias[]) {
  const porId = new Map(cartoes.map((k) => [k.id, k]));
  return (a: Avulso) => (a.cartao_id ? mesDaFatura(a.data, porId.get(a.cartao_id)) : a.data.slice(0, 7));
}
export const entradaFixaAtiva = (x: EntradaFixa, mes: string) => (!x.inicio || x.inicio <= mes) && (!x.fim || x.fim >= mes);

// Ajuste automático: o que passou do orçado numa categoria (ou foi gasto em categoria sem orçamento)
// sai da folga das outras, proporcional ao que sobra em cada uma. Sem folga, sai do dinheiro sem destino e, por último, da reserva do mês.
// "Pode gastar" = o que ainda resta do limite das categorias (zera quando todos os limites foram usados),
// sem passar do dinheiro que sobra depois de guardar.
type LinhaOrc = { categoria: string; orcado: number; realizado: number };
export function ajustarOrcamento(linhas: LinhaOrc[], reservaMes: number, sobra: number) {
  const arred = (n: number) => Math.round(n * 100) / 100;
  const estouro = linhas.reduce((t, x) => t + Math.max(x.realizado - x.orcado, 0), 0);
  const folgaDe = (x: LinhaOrc) => (x.orcado > 0 ? Math.max(x.orcado - x.realizado, 0) : 0);
  const folga = linhas.reduce((t, x) => t + folgaDe(x), 0);
  const deCategorias = Math.min(estouro, folga);
  const resto = Math.max(estouro - deCategorias, 0);
  const cortaria = Math.min(resto, Math.max(reservaMes, 0));
  // Dinheiro do mês que não está em nenhum limite nem na reserva cobre o estouro antes: volta direto para a reserva.
  const semDestino = Math.max(sobra - (folga - deCategorias) - (reservaMes - cortaria), 0);
  const deSobra = Math.min(cortaria, semDestino);
  const daReserva = cortaria - deSobra;
  // Parte do estouro que foi coberta (sobras das outras categorias e reserva).
  const cobertura = estouro > 0 ? (deCategorias + deSobra + daReserva) / estouro : 0;
  const orcamento = linhas.map((x) => {
    const corte = folga > 0 ? (folgaDe(x) / folga) * deCategorias : 0;
    const reforco = x.realizado > x.orcado ? (x.realizado - x.orcado) * cobertura : 0;
    return { ...x, ajustado: arred(x.realizado > x.orcado ? x.orcado + reforco : x.orcado - corte), corte: arred(corte), reforco: arred(reforco) };
  });
  const reservaAjustada = arred(reservaMes - daReserva);
  return {
    orcamento,
    resumo: { estouro: arred(estouro), deCategorias: arred(deCategorias), deSobra: arred(deSobra), daReserva: arred(daReserva), reservaAjustada, descoberto: arred(Math.max(resto - cortaria, 0)) },
    // Sem orçamento cadastrado, vale a conta antiga: sobra menos o que vai guardar.
    livre: linhas.some((x) => x.orcado > 0) ? arred(Math.max(Math.min(folga - deCategorias, sobra - reservaAjustada), 0)) : arred(sobra - reservaAjustada),
  };
}

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
function compraDe(p?: { data_compra?: string | null; inicio?: string | null }) {
  if (p?.data_compra) { const [y, m, d] = p.data_compra.split("-"); return ` · compra ${d}/${m}/${y.slice(2)}`; }
  if (p?.inicio) { const [y, m] = p.inicio.split("-"); return ` · 1ª parcela ${MESES_CURTOS[Number(m) - 1]}/${y.slice(2)}`; }
  return "";
}
export const catDoCusto = (c: Custo) => {
  const cat = categoriaValida(c.categoria) ?? categorizar(c.item, c.grupo);
  // Grupo Trabalho manda: se a categoria for pessoal, conta como "Trabalho e estudos".
  if (c.grupo === "operacao" && CATEGORIAS.find((k) => k.id === cat)?.grupo !== "operacao") return "trabalho";
  return cat;
};
export const catDaParcela = (p: Parcelamento) => categoriaValida(p.categoria) ?? categorizar(p.descricao);

// Dia de 1 a 31, ou null quando vazio. undefined = inválido.
export function diaOuNulo(v: unknown): number | null | undefined {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : undefined;
}
// Id de cartão (inteiro positivo) ou null quando "sem cartão".
// Forma de pagamento quando não é cartão.
export function formaOuNula(v: unknown, cartao: number | null): string | null {
  return !cartao && typeof v === "string" && ["boleto", "pix", "debito"].includes(v) ? v : null;
}
// Conta de onde saiu o dinheiro, só quando não é cartão.
export function contaOuNula(v: unknown, cartao: number | null): string | null {
  if (cartao || typeof v !== "string") return null;
  const t = v.trim().slice(0, 40);
  return t || null;
}
export function cartaoOuNulo(v: unknown): number | null {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function extras(
  env: Db, mes: string, custosMes: (Custo & { pago: boolean })[], avulsos: Avulso[],
  parcs: Parcelamento[], parcelasMes: ParcMes[], caixa: Caixa,
) {
  const [cartoes, faturas, orc, metas, reservas, metasMes, prevista, comReserva] = await Promise.all([
    env.DB.prepare("SELECT * FROM cartoes ORDER BY nome").all<Cartao>(),
    env.DB.prepare("SELECT cartao_id FROM faturas_pagas WHERE mes = ?").bind(mes).all<{ cartao_id: number }>(),
    // Orçamento vale do mês em que foi definido em diante, até ser trocado.
    env.DB.prepare("SELECT categoria, valor FROM orcamento o WHERE mes = (SELECT MAX(mes) FROM orcamento x WHERE x.categoria = o.categoria AND x.mes <= ?)").bind(mes).all<{ categoria: string; valor: number }>(),
    env.DB.prepare("SELECT * FROM metas ORDER BY id").all<Meta>(),
    env.DB.prepare("SELECT * FROM reservas ORDER BY data DESC, id DESC").all<Reserva>(),
    env.DB.prepare("SELECT * FROM metas_mes WHERE mes = ? ORDER BY id").bind(mes).all<MetaMes>(),
    env.DB.prepare("SELECT valor FROM reserva_prevista WHERE mes = ?").bind(mes).first<{ valor: number }>().catch(() => null),
    env.DB.prepare("SELECT id, item, valor, res_parcelas, res_inicio FROM custos WHERE res_parcelas > 0").all<{ id: number; item: string; valor: number; res_parcelas: number; res_inicio: string }>().catch(() => ({ results: [] as { id: number; item: string; valor: number; res_parcelas: number; res_inicio: string }[] })),
  ]);
  // Contas pagas com dinheiro da reserva (ex.: assinatura anual): no mês da cobrança não pesam no orçamento;
  // a devolução entra no "previsto guardar" dos meses combinados.
  const pagoComReserva = custosMes.filter((c) => Number(c.res_parcelas) > 0);
  const valorComReserva = somaV(pagoComReserva);
  const devolverEm = (m: string) => comReserva.results.map((c) => ({ id: c.id, nome: c.item, valor: devolucaoNoMes(c, m), n: mesesEntreLocal(c.res_inicio, m) + 1, de: c.res_parcelas })).filter((x) => x.valor > 0);
  const devolverMes = devolverEm(mes);
  const parcPorId = new Map(parcs.map((p) => [p.id, p]));

  // Orçado x realizado: gastos avulsos + contas fixas + parcelas do mês, cada um na sua categoria.
  const real = new Map<string, number>();
  const somar = (cat: string, v: number) => real.set(cat, (real.get(cat) || 0) + v);
  avulsos.forEach((a) => somar(String(a.categoria), a.valor));
  custosMes.forEach((c) => { if (!(Number(c.res_parcelas) > 0)) somar(catDoCusto(c), c.valor); });
  parcelasMes.forEach((x) => { const p = parcPorId.get(x.id); if (p) somar(catDaParcela(p), x.valor); });
  const orcMap = new Map(orc.results.map((o) => [o.categoria, o.valor]));
  const orcamento = CATEGORIAS.map((k) => ({ categoria: k.id, orcado: orcMap.get(k.id) || 0, realizado: r2(real.get(k.id) || 0) }));

  // Cartões: fatura do mês = contas fixas, parcelas e gastos lançados naquele cartão.
  const pagas = new Set(faturas.results.map((f) => f.cartao_id));
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const listaCartoes = cartoes.results.map((k) => {
    const itens = [
      ...custosMes.filter((c) => c.cartao_id === k.id).map((c) => ({ tipo: "fixo", nome: c.item, valor: c.valor, extra: `${c.anual ? "Conta anual" : "Conta fixa"}${c.dia ? ` · todo dia ${String(c.dia).padStart(2, "0")}` : ""}${Number(c.res_parcelas) > 0 ? " · paga com a reserva" : ""}`, pago: c.pago })),
      ...parcelasMes.filter((x) => parcPorId.get(x.id)?.cartao_id === k.id).map((x) => ({ tipo: "parc", nome: x.descricao, valor: x.valor, extra: `${x.parcelas > 1 ? `Parcela ${x.n}/${x.parcelas}` : "Parcela única"}${compraDe(parcPorId.get(x.id))}`, pago: !!x.pago })),
      ...avulsos.filter((a) => a.cartao_id === k.id).map((a) => ({ tipo: "avulso", nome: a.descricao, valor: a.valor, extra: `Gasto · ${dm(a.data)}`, pago: true })),
    ].sort((a, b) => b.valor - a.valor);
    return { ...k, itens, total: somaV(itens), pago: pagas.has(k.id) };
  });

  // Reserva: o que foi guardado no mês, o total por meta e por lugar.
  const doMes = reservas.results.filter((x) => x.data.startsWith(mes));
  // Rendimento não saiu do salário: não entra no "guardado do mês" nem abate da sobra.
  const guardadoMes = somaV(doMes.filter((x) => !x.rendimento));
  const rendimentoMes = somaV(doMes.filter((x) => x.rendimento));
  const porLocal = new Map<string, number>();
  reservas.results.forEach((x) => porLocal.set(x.local, (porLocal.get(x.local) || 0) + x.valor));
  // Guardado até o fim do mês escolhido, separado por tipo + banco.
  const ateMes = reservas.results.filter((x) => x.data.slice(0, 7) <= mes);
  const porOnde = new Map<string, { tipo: string | null; banco: string | null; local: string; valor: number }>();
  ateMes.forEach((x) => {
    const chave = x.tipo || x.banco ? `${x.tipo}|${x.banco}` : x.local;
    const atual = porOnde.get(chave) || { tipo: x.tipo, banco: x.banco, local: x.local, valor: 0 };
    atual.valor += x.valor;
    porOnde.set(chave, atual);
  });
  // Previsão de guardar: 10% do que entra no mês, a não ser que tenha sido editada para este mês.
  const previstoBase = prevista ? prevista.valor : r2(caixa.entrou * 0.1);
  const previsto = r2(previstoBase + somaV(devolverMes));
  const reserva = {
    doMes, guardadoMes, previsto, previstoBase, devolver: devolverMes, pagoComReserva: valorComReserva, editado: !!prevista,
    abate: Math.max(previsto, guardadoMes),
    minimo: r2(caixa.entrou * 0.1),
    livre: r2(caixa.sobra - guardadoMes),
    total: somaV(reservas.results),
    totalAteMes: somaV(ateMes),
    rendimentoMes,
    ultima: reservas.results.find((x) => !x.rendimento && x.valor > 0) || null,
    rendimentoAteMes: somaV(ateMes.filter((x) => x.rendimento)),
    onde: [...porOnde.values()].map((x) => ({ ...x, valor: r2(x.valor) })).filter((x) => Math.abs(x.valor) > 0.004).sort((a, b) => b.valor - a.valor),
    locais: [...porLocal].map(([local, valor]) => ({ local, valor: r2(valor) })).sort((a, b) => b.valor - a.valor),
  };
  // Meses futuros: soma também o que ainda falta guardar do previsto (10% ou valor editado) de cada mês,
  // do mês atual até o escolhido.
  const mesHoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()).slice(0, 7);
  const aGuardar: { mes: string; valor: number }[] = [];
  if (mes >= mesHoje) {
    const [ents, fixas, prevs] = await Promise.all([
      env.DB.prepare("SELECT substr(data, 1, 7) AS mes, SUM(valor) AS v FROM entradas WHERE substr(data, 1, 7) >= ? AND substr(data, 1, 7) < ? GROUP BY 1").bind(mesHoje, mes).all<{ mes: string; v: number }>(),
      env.DB.prepare("SELECT * FROM entradas_fixas").all<EntradaFixa>(),
      env.DB.prepare("SELECT mes, valor FROM reserva_prevista WHERE mes >= ? AND mes < ?").bind(mesHoje, mes).all<{ mes: string; valor: number }>().catch(() => ({ results: [] as { mes: string; valor: number }[] })),
    ]);
    const entMes = new Map(ents.results.map((x) => [x.mes, x.v]));
    const prevMes = new Map(prevs.results.map((x) => [x.mes, x.valor]));
    for (let m = mesHoje; m <= mes; m = somarMeses(m, 1)) {
      const prev = m === mes ? previsto
        : r2((prevMes.has(m) ? prevMes.get(m)! : r2(((entMes.get(m) || 0) + somaV(fixas.results.filter((x) => entradaFixaAtiva(x, m)))) * 0.1)) + somaV(devolverEm(m)));
      const feito = somaV(reservas.results.filter((x) => !x.rendimento && x.data.startsWith(m)));
      const falta = r2(prev - feito);
      if (falta > 0.004) aGuardar.push({ mes: m, valor: falta });
    }
  }
  (reserva as any).aGuardar = aGuardar;
  (reserva as any).projetado = r2(reserva.totalAteMes + somaV(aGuardar));
  const ajuste = ajustarOrcamento(orcamento, reserva.abate, r2(caixa.sobra));
  reserva.livre = ajuste.livre;
  // O previsto vai para a meta da reserva mais recente.
  const metaPadrao = reservas.results.find((x) => x.meta_id)?.meta_id ?? null;
  const listaMetas = metas.results.map((m) => ({ ...m, guardado: somaV(reservas.results.filter((x) => x.meta_id === m.id)), guardadoAteMes: somaV(ateMes.filter((x) => x.meta_id === m.id)), projetadoAteMes: r2(somaV(ateMes.filter((x) => x.meta_id === m.id)) + (m.id === metaPadrao ? somaV(aGuardar) : 0)) }));

  return { cartoes: listaCartoes, orcamento: ajuste.orcamento, ajuste: ajuste.resumo, reserva, metas: listaMetas, metasMes: metasMes.results.map((x) => ({ ...x, feita: !!x.feita })) };
}

// Pagar a fatura marca juntas as contas fixas e as parcelas daquele cartão no mês (e desmarcar desfaz).
async function marcarFatura(env: Db, mes: string, cartaoId: number, pago: boolean) {
  const [custos, parcs] = await Promise.all([
    env.DB.prepare("SELECT id, inicio FROM custos WHERE cartao_id = ?").bind(cartaoId).all<{ id: number; inicio: string | null }>(),
    env.DB.prepare("SELECT * FROM parcelamentos WHERE cartao_id = ?").bind(cartaoId).all<Parcelamento>(),
  ]);
  const st = [env.DB.prepare(pago ? "INSERT OR IGNORE INTO faturas_pagas (mes, cartao_id) VALUES (?, ?)" : "DELETE FROM faturas_pagas WHERE mes = ? AND cartao_id = ?").bind(mes, cartaoId)];
  for (const c of custos.results) {
    if (c.inicio && c.inicio > mes) continue;
    st.push(env.DB.prepare(pago ? "INSERT OR IGNORE INTO pagos (mes, custo_id) VALUES (?, ?)" : "DELETE FROM pagos WHERE mes = ? AND custo_id = ?").bind(mes, c.id));
  }
  for (const p of parcs.results) {
    if (!parcelaDoMes(p, mes)) continue;
    st.push(env.DB.prepare(pago ? "INSERT OR IGNORE INTO pagos_parc (mes, parc_id) VALUES (?, ?)" : "DELETE FROM pagos_parc WHERE mes = ? AND parc_id = ?").bind(mes, p.id));
  }
  await env.DB.batch(st);
}

const json = (dado: unknown, status = 200) =>
  new Response(JSON.stringify(dado), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const erro = (msg: string, status = 400) => json({ erro: msg }, status);
const ok = () => json({ ok: true });
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
async function corpo(req: Request): Promise<Record<string, unknown>> {
  try { return (await req.json()) as Record<string, unknown>; } catch { return {}; }
}

// Rotas novas. Devolve null quando a rota não é daqui.
export async function apiPlanejar(req: Request, env: Db, p: string, metodo: string): Promise<Response | null> {
  // Cartões
  if (p === "/api/cartoes" && metodo === "POST") {
    const b = await corpo(req);
    const nome = texto(b.nome, 40);
    const fechamento = diaOuNulo(b.fechamento), vencimento = diaOuNulo(b.vencimento);
    if (!nome) return erro("Dê um nome ao cartão.");
    if (fechamento === undefined || vencimento === undefined) return erro("Os dias vão de 1 a 31.");
    // Cores no formato #rrggbb; vazio = cor padrão do banco (ou cinza).
    const cor = (v: unknown) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null);
    const fundo = cor(b.cor), letras = cor(b.cor_texto);
    if (b.id) await env.DB.prepare("UPDATE cartoes SET nome = ?, fechamento = ?, vencimento = ?, cor = ?, cor_texto = ? WHERE id = ?").bind(nome, fechamento, vencimento, fundo, letras, Number(b.id)).run();
    else await env.DB.prepare("INSERT INTO cartoes (nome, fechamento, vencimento, cor, cor_texto) VALUES (?, ?, ?, ?, ?)").bind(nome, fechamento, vencimento, fundo, letras).run();
    return ok();
  }
  const delCartao = p.match(/^\/api\/cartoes\/(\d+)$/);
  if (delCartao && metodo === "DELETE") {
    const id = Number(delCartao[1]);
    // Os gastos continuam; só deixam de estar ligados ao cartão.
    await env.DB.batch([
      env.DB.prepare("UPDATE custos SET cartao_id = NULL WHERE cartao_id = ?").bind(id),
      env.DB.prepare("UPDATE avulsos SET cartao_id = NULL WHERE cartao_id = ?").bind(id),
      env.DB.prepare("UPDATE parcelamentos SET cartao_id = NULL WHERE cartao_id = ?").bind(id),
      env.DB.prepare("DELETE FROM faturas_pagas WHERE cartao_id = ?").bind(id),
      env.DB.prepare("DELETE FROM cartoes WHERE id = ?").bind(id),
    ]);
    return ok();
  }
  if (p === "/api/fatura-paga" && metodo === "POST") {
    const b = await corpo(req);
    if (!MES.test(String(b.mes)) || !Number.isInteger(Number(b.cartao_id))) return erro("Pedido inválido.");
    await marcarFatura(env, String(b.mes), Number(b.cartao_id), !!b.pago);
    return ok();
  }
  // Trocar o cartão de um gasto avulso.
  const cartAvulso = p.match(/^\/api\/avulsos\/(\d+)\/cartao$/);
  if (cartAvulso && metodo === "PUT") {
    await env.DB.prepare("UPDATE avulsos SET cartao_id = ? WHERE id = ?").bind(cartaoOuNulo((await corpo(req)).cartao_id), Number(cartAvulso[1])).run();
    return ok();
  }

  // Entradas fixas (salários) e marcar como recebida no mês.
  if (p === "/api/entradas-fixas" && metodo === "POST") {
    const b = await corpo(req);
    const descricao = texto(b.descricao, 80);
    const valor = Number(b.valor);
    const dia = diaOuNulo(b.dia);
    const inicio = b.inicio ? String(b.inicio) : null, fim = b.fim ? String(b.fim) : null;
    if (!descricao || !Number.isFinite(valor) || valor <= 0 || valor > 1e7) return erro("Preencha o nome e um valor maior que zero.");
    if (dia === undefined) return erro("O dia vai de 1 a 31.");
    if ((inicio && !MES.test(inicio)) || (fim && !MES.test(fim)) || (inicio && fim && fim < inicio)) return erro("Confira os meses de início e fim.");
    if (b.id) await env.DB.prepare("UPDATE entradas_fixas SET descricao = ?, valor = ?, dia = ?, inicio = ?, fim = ? WHERE id = ?").bind(descricao, valor, dia, inicio, fim, Number(b.id)).run();
    else await env.DB.prepare("INSERT INTO entradas_fixas (descricao, valor, dia, inicio, fim) VALUES (?, ?, ?, ?, ?)").bind(descricao, valor, dia, inicio, fim).run();
    return ok();
  }
  const delEf = p.match(/^\/api\/entradas-fixas\/(\d+)$/);
  if (delEf && metodo === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM recebidas WHERE entrada_id = ?").bind(Number(delEf[1])),
      env.DB.prepare("DELETE FROM entradas_fixas WHERE id = ?").bind(Number(delEf[1])),
    ]);
    return ok();
  }
  if (p === "/api/recebida" && metodo === "POST") {
    const b = await corpo(req);
    if (!MES.test(String(b.mes)) || !Number.isInteger(Number(b.entrada_id))) return erro("Pedido inválido.");
    await env.DB.prepare(b.recebida ? "INSERT OR IGNORE INTO recebidas (mes, entrada_id) VALUES (?, ?)" : "DELETE FROM recebidas WHERE mes = ? AND entrada_id = ?").bind(String(b.mes), Number(b.entrada_id)).run();
    return ok();
  }

  // Previsão de reserva do mês: valor vazio volta para os 10% automáticos.
  if (p === "/api/reserva-prevista" && metodo === "POST") {
    const b = await corpo(req);
    if (!MES.test(String(b.mes))) return erro("Mês inválido.");
    if (b.valor === null || b.valor === "" || b.valor === undefined) {
      await env.DB.prepare("DELETE FROM reserva_prevista WHERE mes = ?").bind(String(b.mes)).run();
      return ok();
    }
    const valor = Number(b.valor);
    if (!Number.isFinite(valor) || valor < 0 || valor > 1e7) return erro("Valor inválido.");
    await env.DB.prepare("INSERT OR REPLACE INTO reserva_prevista (mes, valor) VALUES (?, ?)").bind(String(b.mes), valor).run();
    return ok();
  }

  // Orçamento: valor 0 = sem orçamento para a categoria a partir deste mês.
  if (p === "/api/orcamento" && metodo === "POST") {
    const b = await corpo(req);
    const valor = b.valor === "" || b.valor === null || b.valor === undefined ? 0 : Number(b.valor);
    if (!MES.test(String(b.mes)) || !categoriaValida(b.categoria) || !Number.isFinite(valor) || valor < 0 || valor > 1e7) return erro("Valor de orçamento inválido.");
    await env.DB.prepare("INSERT OR REPLACE INTO orcamento (mes, categoria, valor) VALUES (?, ?, ?)").bind(String(b.mes), String(b.categoria), valor).run();
    return ok();
  }

  // Reserva (dinheiro guardado). Valor negativo = retirada.
  if (p === "/api/reservas" && metodo === "POST") {
    const b = await corpo(req);
    const tipo = typeof b.tipo === "string" && TIPOS_RESERVA[b.tipo] ? b.tipo : null;
    const banco = texto(b.banco, 40) || null;
    const aplicacao = texto(b.aplicacao, 60) || null;
    // "Cofrinho · PicPay", ou o texto antigo de "onde guardou" se vier só ele.
    const local = tipo || banco ? [tipo ? TIPOS_RESERVA[tipo] : "", banco || ""].filter(Boolean).join(" · ") : texto(b.local, 60);
    const valor = Number(b.valor);
    const meta = cartaoOuNulo(b.meta_id);
    if (!DATA.test(String(b.data)) || !local || !Number.isFinite(valor) || valor === 0 || Math.abs(valor) > 1e7) return erro("Preencha a data, onde guardou e o valor.");
    await env.DB.prepare("INSERT INTO reservas (data, local, valor, meta_id, tipo, banco, aplicacao) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(String(b.data), local, valor, meta, tipo, banco, aplicacao).run();
    return ok();
  }
  // Atualizar saldo de um lugar: grava a diferença como rendimento.
  if (p === "/api/reservas/saldo" && metodo === "POST") {
    const b = await corpo(req);
    const saldo = Number(b.saldo);
    const data = String(b.data);
    const tipo = typeof b.tipo === "string" && TIPOS_RESERVA[b.tipo] ? b.tipo : null;
    const banco = texto(b.banco, 40) || null;
    const local = texto(b.local, 60);
    if (!DATA.test(data) || !Number.isFinite(saldo) || saldo < 0 || saldo > 1e8 || (!tipo && !banco && !local)) return erro("Escolha o lugar e informe o saldo.");
    const doLugar = (await env.DB.prepare("SELECT * FROM reservas WHERE data <= ? ORDER BY data DESC, id DESC").bind(data).all<Reserva>()).results
      .filter((x) => (tipo || banco ? x.tipo === tipo && x.banco === banco : x.local === local));
    const atual = somaV(doLugar);
    const dif = r2(saldo - atual);
    if (Math.abs(dif) < 0.005) return erro("O saldo já está igual ao do app.");
    const ult = doLugar[0];
    await env.DB.prepare("INSERT INTO reservas (data, local, valor, meta_id, tipo, banco, aplicacao, rendimento) VALUES (?, ?, ?, ?, ?, ?, ?, 1)")
      .bind(data, ult ? ult.local : local, dif, ult ? ult.meta_id : null, tipo, banco, ult ? ult.aplicacao : null).run();
    return ok();
  }
  const delRes = p.match(/^\/api\/reservas\/(\d+)$/);
  if (delRes && metodo === "DELETE") {
    await env.DB.batch([env.DB.prepare("INSERT OR IGNORE INTO ignorados_banco (externo) SELECT externo FROM reservas WHERE id = ? AND externo IS NOT NULL AND externo NOT LIKE 'rend-%'").bind(Number(delRes[1])), env.DB.prepare("DELETE FROM reservas WHERE id = ?").bind(Number(delRes[1]))]);
    return ok();
  }

  // Metas de dinheiro guardado (ex.: Casamento, R$ 200.000).
  if (p === "/api/metas" && metodo === "POST") {
    const b = await corpo(req);
    const nome = texto(b.nome, 60);
    const alvo = b.alvo === "" || b.alvo === null || b.alvo === undefined ? null : Number(b.alvo);
    if (!nome) return erro("Dê um nome à meta.");
    if (alvo !== null && (!Number.isFinite(alvo) || alvo < 0 || alvo > 1e9)) return erro("Valor da meta inválido.");
    if (b.id) await env.DB.prepare("UPDATE metas SET nome = ?, alvo = ? WHERE id = ?").bind(nome, alvo, Number(b.id)).run();
    else await env.DB.prepare("INSERT INTO metas (nome, alvo) VALUES (?, ?)").bind(nome, alvo).run();
    return ok();
  }
  const delMeta = p.match(/^\/api\/metas\/(\d+)$/);
  if (delMeta && metodo === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("UPDATE reservas SET meta_id = NULL WHERE meta_id = ?").bind(Number(delMeta[1])),
      env.DB.prepare("DELETE FROM metas WHERE id = ?").bind(Number(delMeta[1])),
    ]);
    return ok();
  }

  // Metas do mês (lista de marcar).
  if (p === "/api/metas-mes" && metodo === "POST") {
    const b = await corpo(req);
    const t = texto(b.texto, 120);
    if (!MES.test(String(b.mes)) || !t) return erro("Escreva a meta.");
    await env.DB.prepare("INSERT INTO metas_mes (mes, texto) VALUES (?, ?)").bind(String(b.mes), t).run();
    return ok();
  }
  if (p === "/api/metas-mes/copiar" && metodo === "POST") {
    const b = await corpo(req);
    if (!MES.test(String(b.de)) || !MES.test(String(b.para))) return erro("Pedido inválido.");
    await env.DB.prepare("INSERT INTO metas_mes (mes, texto) SELECT ?, texto FROM metas_mes WHERE mes = ? ORDER BY id").bind(String(b.para), String(b.de)).run();
    return ok();
  }
  const mm = p.match(/^\/api\/metas-mes\/(\d+)$/);
  if (mm && metodo === "PUT") {
    await env.DB.prepare("UPDATE metas_mes SET feita = ? WHERE id = ?").bind((await corpo(req)).feita ? 1 : 0, Number(mm[1])).run();
    return ok();
  }
  if (mm && metodo === "DELETE") {
    await env.DB.prepare("DELETE FROM metas_mes WHERE id = ?").bind(Number(mm[1])).run();
    return ok();
  }
  return null;
}

function mesesEntreLocal(de: string, ate: string): number {
  const [y1, m1] = de.split("-").map(Number), [y2, m2] = ate.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}
