// Planejamento: orçado x realizado por categoria, cartões e faturas, reserva (cofrinho) com metas
// de dinheiro guardado, e a lista de metas do mês. Inspirado numa planilha de orçamento pessoal.
import { CATEGORIAS, categoriaValida, categorizar, parcelaDoMes, type Avulso, type Caixa, type Custo, type Parcelamento } from "./calc";

type Db = { DB: D1Database };
type ParcMes = { id: number; descricao: string; valor: number; n: number; parcelas: number; dia: number | null; pago?: boolean };
type Cartao = { id: number; nome: string; fechamento: number | null; vencimento: number | null; cor: string | null; cor_texto: string | null };
type Reserva = { id: number; data: string; local: string; valor: number; meta_id: number | null };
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
// sai da folga das outras, proporcional ao que sobra em cada uma. Se não houver folga, sai da reserva do mês.
type LinhaOrc = { categoria: string; orcado: number; realizado: number };
export function ajustarOrcamento(linhas: LinhaOrc[], reservaMes: number, sobra: number) {
  const arred = (n: number) => Math.round(n * 100) / 100;
  const estouro = linhas.reduce((t, x) => t + Math.max(x.realizado - x.orcado, 0), 0);
  const folgaDe = (x: LinhaOrc) => (x.orcado > 0 ? Math.max(x.orcado - x.realizado, 0) : 0);
  const folga = linhas.reduce((t, x) => t + folgaDe(x), 0);
  const deCategorias = Math.min(estouro, folga);
  const daReserva = Math.min(Math.max(estouro - deCategorias, 0), Math.max(reservaMes, 0));
  const orcamento = linhas.map((x) => {
    const corte = folga > 0 ? (folgaDe(x) / folga) * deCategorias : 0;
    return { ...x, ajustado: arred(x.realizado > x.orcado ? x.orcado : x.orcado - corte), corte: arred(corte) };
  });
  const reservaAjustada = arred(reservaMes - daReserva);
  return {
    orcamento,
    resumo: { estouro: arred(estouro), deCategorias: arred(deCategorias), daReserva: arred(daReserva), reservaAjustada, descoberto: arred(Math.max(estouro - deCategorias - daReserva, 0)) },
    livre: arred(sobra - reservaAjustada),
  };
}

export const catDoCusto =(c: Custo) => categoriaValida(c.categoria) ?? categorizar(c.item, c.grupo);
export const catDaParcela = (p: Parcelamento) => categoriaValida(p.categoria) ?? categorizar(p.descricao);

// Dia de 1 a 31, ou null quando vazio. undefined = inválido.
export function diaOuNulo(v: unknown): number | null | undefined {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : undefined;
}
// Id de cartão (inteiro positivo) ou null quando "sem cartão".
export function cartaoOuNulo(v: unknown): number | null {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function extras(
  env: Db, mes: string, custosMes: (Custo & { pago: boolean })[], avulsos: Avulso[],
  parcs: Parcelamento[], parcelasMes: ParcMes[], caixa: Caixa,
) {
  const [cartoes, faturas, orc, metas, reservas, metasMes, prevista] = await Promise.all([
    env.DB.prepare("SELECT * FROM cartoes ORDER BY nome").all<Cartao>(),
    env.DB.prepare("SELECT cartao_id FROM faturas_pagas WHERE mes = ?").bind(mes).all<{ cartao_id: number }>(),
    // Orçamento vale do mês em que foi definido em diante, até ser trocado.
    env.DB.prepare("SELECT categoria, valor FROM orcamento o WHERE mes = (SELECT MAX(mes) FROM orcamento x WHERE x.categoria = o.categoria AND x.mes <= ?)").bind(mes).all<{ categoria: string; valor: number }>(),
    env.DB.prepare("SELECT * FROM metas ORDER BY id").all<Meta>(),
    env.DB.prepare("SELECT * FROM reservas ORDER BY data DESC, id DESC").all<Reserva>(),
    env.DB.prepare("SELECT * FROM metas_mes WHERE mes = ? ORDER BY id").bind(mes).all<MetaMes>(),
    env.DB.prepare("SELECT valor FROM reserva_prevista WHERE mes = ?").bind(mes).first<{ valor: number }>().catch(() => null),
  ]);
  const parcPorId = new Map(parcs.map((p) => [p.id, p]));

  // Orçado x realizado: gastos avulsos + contas fixas + parcelas do mês, cada um na sua categoria.
  const real = new Map<string, number>();
  const somar = (cat: string, v: number) => real.set(cat, (real.get(cat) || 0) + v);
  avulsos.forEach((a) => somar(String(a.categoria), a.valor));
  custosMes.forEach((c) => somar(catDoCusto(c), c.valor));
  parcelasMes.forEach((x) => { const p = parcPorId.get(x.id); if (p) somar(catDaParcela(p), x.valor); });
  const orcMap = new Map(orc.results.map((o) => [o.categoria, o.valor]));
  const orcamento = CATEGORIAS.map((k) => ({ categoria: k.id, orcado: orcMap.get(k.id) || 0, realizado: r2(real.get(k.id) || 0) }));

  // Cartões: fatura do mês = contas fixas, parcelas e gastos lançados naquele cartão.
  const pagas = new Set(faturas.results.map((f) => f.cartao_id));
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const listaCartoes = cartoes.results.map((k) => {
    const itens = [
      ...custosMes.filter((c) => c.cartao_id === k.id).map((c) => ({ tipo: "fixo", nome: c.item, valor: c.valor, extra: "Conta fixa", pago: c.pago })),
      ...parcelasMes.filter((x) => parcPorId.get(x.id)?.cartao_id === k.id).map((x) => ({ tipo: "parc", nome: x.descricao, valor: x.valor, extra: x.parcelas > 1 ? `Parcela ${x.n}/${x.parcelas}` : "Parcela única", pago: !!x.pago })),
      ...avulsos.filter((a) => a.cartao_id === k.id).map((a) => ({ tipo: "avulso", nome: a.descricao, valor: a.valor, extra: `Gasto · ${dm(a.data)}`, pago: true })),
    ].sort((a, b) => b.valor - a.valor);
    return { ...k, itens, total: somaV(itens), pago: pagas.has(k.id) };
  });

  // Reserva: o que foi guardado no mês, o total por meta e por lugar.
  const doMes = reservas.results.filter((x) => x.data.startsWith(mes));
  const guardadoMes = somaV(doMes);
  const porLocal = new Map<string, number>();
  reservas.results.forEach((x) => porLocal.set(x.local, (porLocal.get(x.local) || 0) + x.valor));
  // Previsão de guardar: 10% do que entra no mês, a não ser que tenha sido editada para este mês.
  const previsto = prevista ? prevista.valor : r2(caixa.entrou * 0.1);
  const reserva = {
    doMes, guardadoMes, previsto, editado: !!prevista,
    abate: Math.max(previsto, guardadoMes),
    minimo: r2(caixa.entrou * 0.1),
    livre: r2(caixa.sobra - guardadoMes),
    total: somaV(reservas.results),
    locais: [...porLocal].map(([local, valor]) => ({ local, valor: r2(valor) })).sort((a, b) => b.valor - a.valor),
  };
  const ajuste = ajustarOrcamento(orcamento, reserva.abate, caixa.sobra);
  reserva.livre = ajuste.livre;
  const listaMetas = metas.results.map((m) => ({ ...m, guardado: somaV(reservas.results.filter((x) => x.meta_id === m.id)) }));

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
    const local = texto(b.local, 60);
    const valor = Number(b.valor);
    const meta = cartaoOuNulo(b.meta_id);
    if (!DATA.test(String(b.data)) || !local || !Number.isFinite(valor) || valor === 0 || Math.abs(valor) > 1e7) return erro("Preencha data, onde guardou e o valor.");
    await env.DB.prepare("INSERT INTO reservas (data, local, valor, meta_id) VALUES (?, ?, ?, ?)").bind(String(b.data), local, valor, meta).run();
    return ok();
  }
  const delRes = p.match(/^\/api\/reservas\/(\d+)$/);
  if (delRes && metodo === "DELETE") {
    await env.DB.prepare("DELETE FROM reservas WHERE id = ?").bind(Number(delRes[1])).run();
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
