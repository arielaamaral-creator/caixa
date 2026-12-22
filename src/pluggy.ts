// Sincroniza sua conta do banco via Open Finance (Meu Pluggy, plano pessoal gratuito).
// Puxa as transacoes da conta corrente e lanca como entradas/gastos, sem duplicar (coluna `externo`).
import { categorizar, custoNoMes, grupoDa, parcelaDoMes, mesesEntre, type Parcelamento } from "./calc";

export type PluggyEnv = {
  DB: D1Database;
  PLUGGY_CLIENT_ID?: string;
  PLUGGY_CLIENT_SECRET?: string;
  PLUGGY_ITEM_ID?: string;
};

const API = "https://api.pluggy.ai";
type Tx = { id: string; date: string; description: string; descriptionRaw?: string | null; amount: number; type: "DEBIT" | "CREDIT"; status?: string };

const titulo = (t: string) => t.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()).trim();

// Aporte ou resgate numa aplicação que o app acompanha como Reserva.
export function reservaDe(tx: Pick<Tx, "description" | "type">): { sinal: 1 | -1; banco: string; local: string; tipo: string } | null {
  const D = tx.description.toUpperCase();
  if (/COFRINHO/.test(D)) return { sinal: /RESGATE/.test(D) ? -1 : /APORTE/.test(D) ? 1 : tx.type === "CREDIT" ? -1 : 1, banco: "PicPay", local: "Cofrinho · PicPay", tipo: "cofrinho" };
  if (/RENDE F[AÁ]CIL/.test(D)) return { sinal: tx.type === "CREDIT" ? -1 : 1, banco: "Banco do Brasil", local: "Rende Fácil · Banco do Brasil", tipo: "investimento" };
  return null;
}

// Movimentos da reserva que já foram lançados à mão. Um lançamento só cobre movimentos de até 5 dias de distância:
// os antigos saem da janela consultada no banco, e sem esse limite o lançamento sobraria e engoliria um depósito novo.
export function cobertosNaMao(
  manuais: { data: string; valor: number; banco: string | null }[],
  movs: { id: string; data: string; valor: number; banco: string; sinal: 1 | -1 }[],
): Set<string> {
  const dist = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
  const saldo = manuais.map((x) => ({ data: x.data.slice(0, 10), banco: (x.banco || "").toLowerCase(), sinal: x.valor >= 0 ? 1 : -1, resta: Math.abs(x.valor) }));
  const cobertos = new Set<string>();
  for (const t of movs.slice().sort((a, b) => a.data.localeCompare(b.data))) {
    const perto = saldo.filter((x) => x.banco === t.banco.toLowerCase() && x.sinal === t.sinal && dist(x.data, t.data) <= 5);
    if (t.valor > perto.reduce((s, x) => s + x.resta, 0) + 0.01) continue;
    cobertos.add(t.id);
    let falta = t.valor;
    for (const x of perto) { const usa = Math.min(x.resta, falta); x.resta -= usa; falta -= usa; }
  }
  return cobertos;
}

// O que fazer com cada linha do extrato. Ajuste as regras para o jeito que o seu banco escreve.
export function classificar(tx: Pick<Tx, "description" | "amount" | "type">):
  | { acao: "ignorar"; motivo: string }
  | { acao: "entrada"; descricao: string }
  | { acao: "gasto"; descricao: string }
  | { acao: "pagar-fixa"; busca: RegExp } {
  const D = tx.description.toUpperCase();
  const valor = Math.abs(tx.amount);
  if (/\bCDB\b|APLICA[CÇ]|RESGATE|POUPAN|APORTE|COFRINHO|RENDE F[AÁ]CIL|INVEST/.test(D)) return { acao: "ignorar", motivo: "aplicação (vai para a reserva, não é gasto)" };
  // Pagamento de fatura: as compras já estão lançadas nos cartões do app; contar a fatura seria contar duas vezes.
  if (tx.type !== "CREDIT" && /FAT(URA)?\.? ?(DO )?CART|PAGTO? (DE )?FATURA|PAGAMENTO (DE )?FATURA|PGTO FATURA|PAGTO\.? CART|PAGAMENTO CART/.test(D)) return { acao: "ignorar", motivo: "pagamento de fatura do cartão" };
  if (tx.type === "CREDIT") {
    if (/SALARIO|SALÁRIO|PAGTO SAL/.test(D)) return { acao: "entrada", descricao: "Salário" };
    const m = tx.description.match(/recebido de\s+(?:[\d.]+\s+)?(.+)/i);
    return { acao: "entrada", descricao: m ? `Pix de ${titulo(m[1])}`.slice(0, 80) : titulo(tx.description).slice(0, 80) };
  }
  // Débito que paga uma conta fixa: marca a conta como paga em vez de lançar gasto novo.
  if (/CONDOMINIO/.test(D)) return { acao: "pagar-fixa", busca: /condom/i };
  if (/ALUGUEL/.test(D)) return { acao: "pagar-fixa", busca: /aluguel/i };
  const regras: [RegExp, string][] = [
    [/FACEBOOK/, "Anúncios Meta"],
    [/BYTEDANCE|TIKTOK/, "Anúncios TikTok"],
    [/IFOOD/, "iFood"],
    [/AMAZON/, "Amazon"],
    [/PIX MARKETPLACE/, "Pix Marketplace"],
    [/PIX AUT/, "Pix automático (assinatura)"],
    [/POSTO/, "Combustível"],
    [/RECARGA/, "Recarga celular"],
    [/DARF|TRIBUTOS FEDERAIS/, "Imposto (DARF)"],
  ];
  for (const [re, nome] of regras) if (re.test(D)) return { acao: "gasto", descricao: nome };
  const pix = tx.description.match(/enviado para\s+(?:[\d.]+\s+)?(.+)/i) || tx.description.match(/^pix enviado\s+(.+?)(?:\s+com saldo)?$/i);
  if (pix) return { acao: "gasto", descricao: `Pix ${titulo(pix[1].replace(/\s+(LTDA|S\.?\s?A)\.?$/i, ""))}`.slice(0, 80) };
  // Compra no cartao de debito: "LOJA CIDADE BRA. Cartão 1234" vira "Loja".
  const loja = tx.description.replace(/\s+\S+\s+BRA\..*$/i, "").replace(/\s+Cart[aã]o\s+\d+.*$/i, "");
  return { acao: "gasto", descricao: titulo(loja || tx.description).slice(0, 80) };
}

// Chaves para lembrar a categoria que você escolheu: as 2 primeiras palavras do nome e, se não for genérica, a 1ª.
const GENERICAS = new Set(["MP", "PG", "PAG", "EC", "DL", "PIX", "TED", "DOC", "PAGAMENTO", "COMPRA", "MERCADOLIVRE", "MERCADOPAGO", "AMAZON", "AMAZONMKTPLC", "SHOPEE", "PICPAY", "PAYPAL", "IOF"]);
export function chaveCat(desc: string): string[] {
  const p = desc.toUpperCase().normalize("NFD").replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w));
  if (!p.length) return [];
  const ks = p.length > 1 ? ["2:" + p[0] + " " + p[1]] : [];
  if (!GENERICAS.has(p[0])) ks.push("1:" + p[0]);
  return ks;
}
// Palavras do nome, para comparar dois lançamentos.
const palavras = (t: string) => t.toUpperCase().normalize("NFD").replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w));
export function parecido(a: string, b: string): number {
  const A = palavras(a);
  let n = 0;
  for (const w of palavras(b)) if (A.some((x) => x === w || (w.length >= 4 && x.length >= 4 && (x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))))) n++;
  return n;
}

async function pluggy<T>(caminho: string, apiKey: string): Promise<T> {
  const r = await fetch(`${API}${caminho}`, { headers: { "X-API-KEY": apiKey } });
  if (!r.ok) throw new Error(`Pluggy ${caminho.split("?")[0]} respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json() as Promise<T>;
}

const somarMes = (m: string, n: number) => { const [y, mm] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
function diaSP(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

export type Resultado = { ok: boolean; novos: number; ignorados: number; erro?: string; quando: string; previa?: unknown[] };
// Previa: le um periodo e devolve como cada linha seria lancada, sem gravar (conferencia contra o extrato).
export type Opcoes = { previaDe?: string; previaAte?: string };

export async function sincronizar(env: PluggyEnv, op: Opcoes & { faturas?: (mes: string) => Promise<{ id: number; nome: string; total: number }[]> } = {}): Promise<Resultado> {
  const quando = new Date().toISOString();
  const previa = op.previaDe ? [] as unknown[] : null;
  const fim = async (r: Resultado) => {
    if (previa) return { ...r, previa };
    await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('pluggy_sync', ?)").bind(JSON.stringify(r)).run();
    return r;
  };
  if (!env.PLUGGY_CLIENT_ID || !env.PLUGGY_CLIENT_SECRET || !env.PLUGGY_ITEM_ID) {
    return fim({ ok: false, novos: 0, ignorados: 0, erro: "Banco ainda não conectado (faltam as chaves da Pluggy).", quando });
  }
  try {
    const auth = await fetch(`${API}/auth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientId: env.PLUGGY_CLIENT_ID, clientSecret: env.PLUGGY_CLIENT_SECRET }) });
    if (!auth.ok) throw new Error(`Pluggy recusou as chaves (${auth.status}).`);
    const { apiKey } = (await auth.json()) as { apiKey: string };

    // Um Item ID por banco conectado; vários separados por vírgula.
    // Aceita o código ou o link copiado do Meu Pluggy: pega todo código no formato de Item ID.
    const itens = [...new Set(env.PLUGGY_ITEM_ID.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [])];
    if (!itens.length) throw new Error("Não achei nenhum Item ID válido (código de 36 caracteres com traços).");
    const contas = { results: [] as { id: string; type: string }[] };
    for (const it of itens) contas.results.push(...(await pluggy<{ results: { id: string; type: string }[] }>(`/accounts?itemId=${encodeURIComponent(it)}`, apiKey)).results);
    // So a conta corrente: as compras do cartao de credito ja aparecem como "fatura" na conta.
    const banco = contas.results.filter((c) => c.type === "BANK");

    // Janela de 15 dias (o Open Finance chega com atraso); o id externo evita duplicar.
    const de = new Date(Date.now() - 15 * 864e5);
    const dateFrom = op.previaDe || diaSP(de);
    const dateTo = op.previaAte || diaSP();
    if (dateFrom > dateTo) return fim({ ok: true, novos: 0, ignorados: 0, quando });

    const custos = (await env.DB.prepare("SELECT id, item, inicio, fim, valor, cartao_id, anual FROM custos").all<{ id: number; item: string; inicio: string | null; fim: string | null; valor: number; cartao_id: number | null; anual: number | null }>()).results;
    // Conta anual: a compra no cartão pode cair no mês antes da fatura.
    const noMesCartao = (x: { inicio: string | null; fim: string | null; anual: number | null }, m: string) => x.anual ? [0, 1].some((d) => custoNoMes(x, somarMes(m, d))) : custoNoMes(x, m);
    // O que já foi lançado à mão no período (com folga de 5 dias), para não lançar duas vezes.
    const desde = [diaSP(new Date(new Date(dateFrom + "T12:00:00Z").getTime() - 5 * 864e5)), dateFrom.slice(0, 7) + "-01"].sort()[0];
    const ateFolga = diaSP(new Date(new Date(dateTo + "T12:00:00Z").getTime() + 5 * 864e5));
    const [manEnt, manAv, fixasEnt, parcs] = await Promise.all([
      env.DB.prepare("SELECT data, valor FROM entradas WHERE externo IS NULL AND data BETWEEN ? AND ?").bind(desde, ateFolga).all<{ data: string; valor: number }>(),
      env.DB.prepare("SELECT data, valor FROM avulsos WHERE externo IS NULL AND cartao_id IS NULL AND data BETWEEN ? AND ?").bind(desde, ateFolga).all<{ data: string; valor: number }>(),
      env.DB.prepare("SELECT * FROM entradas_fixas").all<{ id: number; descricao: string; valor: number; inicio: string | null; fim: string | null }>().catch(() => ({ results: [] as { id: number; descricao: string; valor: number; inicio: string | null; fim: string | null }[] })),
      env.DB.prepare("SELECT * FROM parcelamentos WHERE cartao_id IS NULL").all<Parcelamento>(),
    ]);
    const dias = (a: string, b: string) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 864e5;
    const igual = (a: number, b: number) => Math.abs(a - b) < 0.015;
    // Categoria que você já escolheu antes para um nome parecido; senão, adivinha pelo nome.
    const aprend = new Map(((await env.DB.prepare("SELECT chave, categoria FROM cat_aprendida").all<{ chave: string; categoria: string }>().catch(() => ({ results: [] as { chave: string; categoria: string }[] }))).results).map((r) => [r.chave, r.categoria]));
    const catDe = (d: string) => { for (const k of chaveCat(d)) { const c = aprend.get(k); if (c) return c as ReturnType<typeof categorizar>; } return categorizar(d); };
    // Cada lançamento manual só "casa" com uma transação do banco.
    const usar = <T extends { data: string; valor: number }>(lista: T[], data: string, valor: number) => {
      const i = lista.findIndex((x) => igual(x.valor, valor) && (dias(x.data, data) <= 5 || x.data.slice(0, 7) === data.slice(0, 7)));
      return i >= 0 ? lista.splice(i, 1)[0] : null;
    };
    const ativo = (x: { inicio: string | null; fim?: string | null; anual?: number | null }, m: string) => custoNoMes(x, m);
    const conferir = (tx: Tx, data: string, valor: number, c: ReturnType<typeof classificar>) => {
      const mes = data.slice(0, 7);
      if (c.acao === "entrada") {
        if (usar(manEnt.results, data, valor)) return { acao: "ignorar" as const, motivo: "já lançada à mão" };
        // Salário/entrada fixa com valor parecido (até 2% de diferença): marca como recebida.
        const fx = fixasEnt.results.find((x) => ativo(x, mes) && Math.abs(x.valor - valor) <= x.valor * 0.02);
        if (fx) return { acao: "receber-fixa" as const, id: fx.id, descricao: fx.descricao };
      }
      if (c.acao === "gasto") {
        if (usar(manAv.results, data, valor)) return { acao: "ignorar" as const, motivo: "já lançado à mão" };
        const k = custos.find((x) => !x.cartao_id && ativo(x, mes) && igual(x.valor, valor));
        if (k) return { acao: "pagar-conta" as const, id: k.id, descricao: k.item };
        const p = parcs.results.map((x) => ({ x, pm: parcelaDoMes(x, mes) })).find((y) => y.pm && igual(y.pm.valor, valor));
        if (p) return { acao: "pagar-parcela" as const, id: p.x.id, descricao: p.x.descricao };
      }
      return c;
    };
    let novos = 0, ignorados = 0;
    const jaPago = new Set<string>();
    // O que você apagou depois de vir do banco não volta.
    const apagados = new Set((await env.DB.prepare("SELECT externo FROM ignorados_banco").all<{ externo: string }>().catch(() => ({ results: [] as { externo: string }[] }))).results.map((x) => x.externo));
    // 1) Junta o extrato de todas as contas.
    const todas: { tx: Tx; conta: string; data: string; valor: number }[] = [];
    for (const conta of banco) {
      let q: string | null = `?accountId=${conta.id}&dateFrom=${dateFrom}&dateTo=${dateTo}`;
      for (let pagina = 0; q && pagina < 30; pagina++) {
        const r: { results: Tx[]; next: string | null } = await pluggy(`/v2/transactions${q}`, apiKey);
        for (const tx of r.results) {
          if (tx.status && tx.status !== "POSTED") { ignorados++; continue; } // pendente nao conta
          const valor = Math.round(Math.abs(tx.amount) * 100) / 100;
          if (valor) todas.push({ tx, conta: conta.id, data: tx.date.slice(0, 10), valor });
        }
        q = r.next;
      }
    }
    // 2) Transferência entre as suas contas: sai de uma e entra em outra, mesmo valor, até 2 dias. Não é gasto nem entrada.
    //    Pix/TED com o seu próprio nome também conta, mesmo que o outro lado ainda não tenha chegado.
    const interna = new Set<string>();
    const sem = (t: string) => t.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
    let dono = "";
    for (const it of itens) { const idt = await pluggy<{ fullName?: string }>(`/identity?itemId=${encodeURIComponent(it)}`, apiKey).catch(() => null); if (idt?.fullName && idt.fullName.trim().split(/\s+/).length >= 2) { dono = sem(idt.fullName.trim()); break; } }
    for (const a of todas) {
      if (a.tx.type !== "DEBIT" || interna.has(a.tx.id) || reservaDe(a.tx)) continue;
      // Entre os candidatos, fica com o de data mais próxima; "Pix recebido" genérico vem antes de quem tem nome de outra pessoa.
      const b = todas.filter((x) => x.tx.type === "CREDIT" && x.conta !== a.conta && !interna.has(x.tx.id) && !reservaDe(x.tx) && igual(x.valor, a.valor) && dias(x.data, a.data) <= 2)
        .sort((x, y) => dias(x.data, a.data) - dias(y.data, a.data) || Number(/^PIX RECEBIDO$|^PIX - RECEBIDO/i.test(y.tx.description)) - Number(/^PIX RECEBIDO$|^PIX - RECEBIDO/i.test(x.tx.description)))[0];
      if (b) { interna.add(a.tx.id); interna.add(b.tx.id); }
    }
    // Sem par (o outro lado ainda não chegou), mas com o seu nome: também é entre as suas contas.
    if (dono) for (const a of todas) if (/PIX|TED|TRANSF|DOC/.test(sem(a.tx.description)) && sem(a.tx.description).includes(dono.split(" ").slice(0, 2).join(" ")) && !reservaDe(a.tx)) interna.add(a.tx.id);
    // 2b) Reserva: o que você já lançou à mão (por banco e sentido, em datas próximas) cobre os movimentos do banco, em ordem de data.
    const manRes = (await env.DB.prepare("SELECT data, valor, banco, meta_id FROM reservas WHERE externo IS NULL AND rendimento = 0").all<{ data: string; valor: number; banco: string | null; meta_id: number | null }>()).results;
    const metaPadrao = manRes.slice().reverse().find((x) => x.meta_id)?.meta_id ?? (await env.DB.prepare("SELECT id FROM metas ORDER BY id LIMIT 1").first<{ id: number }>())?.id ?? null;
    const resManual = cobertosNaMao(manRes, todas.flatMap((t) => { const r = reservaDe(t.tx); return r ? [{ id: t.tx.id, data: t.data, valor: t.valor, banco: r.banco, sinal: r.sinal }] : []; }));
    // 3) Faturas de cada mês (para reconhecer pagamento de fatura pelo valor).
    const fatCache = new Map<string, { id: number; nome: string; total: number }[]>();
    const faturasDe = async (m: string) => { if (!op.faturas) return []; if (!fatCache.has(m)) fatCache.set(m, await op.faturas(m).catch(() => [])); return fatCache.get(m)!; };
    const stmts: D1PreparedStatement[] = [];
    const ajustes: D1PreparedStatement[] = [];
    for (const { tx, data, valor } of todas) {
      let c: any;
      const res = reservaDe(tx);
      // Apagado por você: fica na lista só para achar o par de uma transferência, mas não volta.
      if (apagados.has(tx.id)) c = { acao: "ignorar", motivo: "você apagou" };
      else if (interna.has(tx.id)) c = { acao: "ignorar", motivo: "transferência entre as suas contas" };
      else if (res && resManual.has(tx.id)) c = { acao: "ignorar", motivo: "reserva já lançada à mão" };
      else if (res) c = { acao: "reserva", local: res.local, banco: res.banco, tipo: res.tipo, valorReserva: res.sinal * valor, descricao: `${res.sinal > 0 ? "Guardou no" : "Tirou do"} ${res.local}` };
      else {
        c = classificar(tx);
        if (tx.type === "DEBIT" && (c.acao !== "ignorar" || /fatura/.test(c.motivo))) {
          const mes = data.slice(0, 7);
          const fat = [...(await faturasDe(mes)), ...(await faturasDe(somarMes(mes, -1)))].find((k) => k.total > 0 && Math.abs(k.total - valor) < 0.02);
          if (fat) c = { acao: "pagar-fatura", id: fat.id, mes: (await faturasDe(mes)).some((k) => k.id === fat.id && Math.abs(k.total - valor) < 0.02) ? mes : somarMes(mes, -1), descricao: `Fatura ${fat.nome}` };
        }
        if (c.acao !== "pagar-fatura" && c.acao !== "ignorar") c = conferir(tx, data, valor, c);
        if ((c.acao === "pagar-conta" || c.acao === "pagar-parcela") && jaPago.has(`${c.acao}${c.id}${data.slice(0, 7)}`)) c = classificar(tx);
        if (c.acao === "pagar-conta" || c.acao === "pagar-parcela") jaPago.add(`${c.acao}${c.id}${data.slice(0, 7)}`);
      }
      if (previa) { previa.push({ data, valor, original: tx.description, ...c, busca: undefined }); continue; }
      if (c.acao === "ignorar") { ignorados++; continue; }
      if (c.acao === "reserva") { stmts.push(env.DB.prepare("INSERT OR IGNORE INTO reservas (data, local, valor, meta_id, tipo, banco, externo) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(data, c.local, c.valorReserva, metaPadrao, c.tipo, c.banco, tx.id)); continue; }
      if (c.acao === "pagar-fatura") { stmts.push(env.DB.prepare("INSERT OR IGNORE INTO faturas_pagas (mes, cartao_id) VALUES (?, ?)").bind(c.mes, c.id)); continue; }
      if (c.acao === "receber-fixa") { stmts.push(env.DB.prepare("INSERT OR IGNORE INTO recebidas (mes, entrada_id) VALUES (?, ?)").bind(data.slice(0, 7), c.id)); continue; }
      if (c.acao === "pagar-conta") { stmts.push(env.DB.prepare("INSERT OR IGNORE INTO pagos (mes, custo_id) VALUES (?, ?)").bind(data.slice(0, 7), c.id)); continue; }
      if (c.acao === "pagar-parcela") { stmts.push(env.DB.prepare("INSERT OR IGNORE INTO pagos_parc (mes, parc_id) VALUES (?, ?)").bind(data.slice(0, 7), c.id)); continue; }
      if (c.acao === "entrada") {
        stmts.push(env.DB.prepare("INSERT OR IGNORE INTO entradas (data, descricao, valor, externo, revisar) VALUES (?, ?, ?, ?, 1)").bind(data, c.descricao, valor, tx.id));
      } else if (c.acao === "gasto") {
        const cat = catDe(c.descricao);
        stmts.push(env.DB.prepare("INSERT OR IGNORE INTO avulsos (data, grupo, descricao, valor, categoria, externo, revisar) VALUES (?, ?, ?, ?, ?, ?, 1)").bind(data, grupoDa(cat), c.descricao, valor, cat, tx.id));
      } else {
        const mes = data.slice(0, 7);
        const custo = custos.find((k) => c.busca.test(k.item) && (!k.inicio || k.inicio <= mes));
        if (custo) stmts.push(env.DB.prepare("INSERT OR IGNORE INTO pagos (mes, custo_id) VALUES (?, ?)").bind(mes, custo.id));
        else ignorados++;
      }
    }
    // 5) Compras no cartão de crédito: cada compra à vista vira um gasto no cartão certo do app.
    //    Pula parcelas (já estão em Parcelamentos), assinaturas cadastradas no cartão e o que você já lançou à mão.
    const cartoesApp = (await env.DB.prepare("SELECT id, nome, fechamento, vencimento FROM cartoes").all<{ id: number; nome: string; fechamento: number | null; vencimento: number | null }>()).results;
    // Mesmo cálculo de planejar.ts: em que mês a compra no cartão é paga.
    const somarM = (m: string, n: number) => { const [y, mm] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
    const faturaDa = (data: string, k: { fechamento: number | null; vencimento: number | null }) => {
      const m = data.slice(0, 7);
      if (!k.fechamento) return m;
      const fecha = Number(data.slice(8, 10)) < k.fechamento ? m : somarM(m, 1);
      return (k.vencimento ? k.vencimento <= k.fechamento : k.fechamento >= 20) ? somarM(fecha, 1) : fecha;
    };
    const cartaoDa = (nome: string) => {
      const N = nome.toUpperCase();
      const re = /PIC ?PAY/.test(N) ? /pic ?pay/i : /MERCADO ?PAGO/.test(N) ? /mercado ?pago/i : /OUROCARD|BANCO DO BRASIL/.test(N) ? /banco do brasil|\bbb\b|ourocard/i : /AMAZON|BRADESCO/.test(N) ? /bradesco|amazon/i : null;
      return re ? cartoesApp.find((k) => re.test(k.nome)) ?? null : null;
    };
    const credito = contas.results.filter((c) => c.type === "CREDIT") as { id: string; type: string; name?: string }[];
    if (credito.length) {
      const desdeC = diaSP(new Date(new Date(dateFrom + "T12:00:00Z").getTime() - 5 * 864e5));
      const manCart: { data: string; valor: number; cartao_id: number | null; externo: string | null; descricao: string; novo?: boolean }[] = (await env.DB.prepare("SELECT data, valor, cartao_id, externo, descricao FROM avulsos WHERE data BETWEEN ? AND ?").bind(desdeC, ateFolga).all<{ data: string; valor: number; cartao_id: number | null; externo: string | null; descricao: string }>()).results;
      const estornos: { tx: Tx; k: { id: number; nome: string }; data: string; valor: number }[] = [];
      const parcs: { id?: number; cartao_id: number | null; valor_parcela: number; valor_primeira: number | null; parcelas: number; inicio: string; externo: string | null; data_compra?: string | null }[] = (await env.DB.prepare("SELECT id, cartao_id, valor_parcela, valor_primeira, parcelas, inicio, externo, data_compra FROM parcelamentos WHERE inicio IS NOT NULL").all<any>()).results;
      // Parcelamento já lançado sem a data da compra: pega a data que o banco manda junto com qualquer parcela.
      const datarParc = (pd: string | undefined, k: { id: number; fechamento: number | null; vencimento: number | null }, nParc: number, valor: number) => {
        if (!pd || previa) return;
        const fat = faturaDa(pd.slice(0, 10), k);
        const alvo = parcs.find((x) => x.id && !x.data_compra && (x.cartao_id === k.id || x.cartao_id === null) && x.parcelas === nParc && (igual(x.valor_parcela, valor) || (x.valor_primeira !== null && igual(x.valor_primeira, valor))) && Math.abs(mesesEntre(x.inicio, fat)) <= 1);
        if (!alvo) return;
        alvo.data_compra = pd.slice(0, 10);
        ajustes.push(env.DB.prepare("UPDATE parcelamentos SET data_compra = ? WHERE id = ? AND data_compra IS NULL").bind(alvo.data_compra, alvo.id));
      };
      const vistos = new Set<string>();
      for (const conta of credito) {
        const k = cartaoDa(conta.name || "");
        if (!k) continue;
        let q: string | null = `?accountId=${conta.id}&dateFrom=${dateFrom}&dateTo=${dateTo}`;
        for (let pagina = 0; q && pagina < 30; pagina++) {
          const r: { results: (Tx & { creditCardMetadata?: { installmentNumber?: number; totalInstallments?: number; purchaseDate?: string } })[]; next: string | null } = await pluggy(`/v2/transactions${q}`, apiKey);
          for (const tx of r.results) {
            if (vistos.has(tx.id)) continue;
            // Dinheiro que voltou para o cartão (compra cancelada): guarda para tirar a compra depois.
            if (tx.type === "CREDIT") {
              vistos.add(tx.id);
              if (!apagados.has(tx.id) && !/PAGAMENTO|PAGTO|PGTO|SALDO ANTERIOR|ROTATIVO|ENCARGO|JUROS|CASHBACK/i.test(tx.description)) estornos.push({ tx, k, data: (tx.date || "").slice(0, 10), valor: Math.round(Math.abs(tx.amount) * 100) / 100 });
              continue;
            }
            if (tx.type !== "DEBIT") continue;
            vistos.add(tx.id);
            // Dia da compra (não o dia em que o banco lançou).
            const data = (tx.creditCardMetadata?.purchaseDate || tx.date).slice(0, 10), valor = Math.round(Math.abs(tx.amount) * 100) / 100, mes = data.slice(0, 7);
            if (!valor) continue;
            // Nome como o banco deu: só tira o "PARC 01/05", a cidade e os espaços sobrando.
            const desc = tx.description.replace(/\s+\*/g, "*").replace(/\s*PARC ?\d+ ?\/ ?\d+.*$/i, "").replace(/\s+\..*$/, "").replace(/\s{2,}.*$/, "").trim().slice(0, 80) || "Compra no cartão";
            let c: any;
            const cm = tx.creditCardMetadata;
            const mp = tx.description.match(/PARC ?(\d+) ?\/ ?(\d+)/i);
            const nParc = cm?.totalInstallments ?? (mp ? Number(mp[2]) : 1), numParc = cm?.installmentNumber ?? (mp ? Number(mp[1]) : 1);
            if (apagados.has(tx.id)) c = { acao: "ignorar", motivo: "você apagou" };
            else if (nParc > 1 && numParc !== 1) { c = { acao: "ignorar", motivo: "parcela (fica em Parcelamentos)" }; datarParc(cm?.purchaseDate, k, nParc, valor); }
            else if (nParc > 1) {
              // Compra parcelada nova: vira um parcelamento (se você ainda não lançou), com a 1ª parcela na fatura certa.
              const fat = faturaDa(data, k);
              const ja = parcs.some((p) => p.externo === tx.id || ((p.cartao_id === k.id || p.cartao_id === null) && p.parcelas === nParc && (igual(p.valor_parcela, valor) || (p.valor_primeira !== null && igual(p.valor_primeira, valor))) && Math.abs(mesesEntre(p.inicio, fat)) <= 1));
              if (ja) { c = { acao: "ignorar", motivo: "parcelamento já lançado" }; datarParc(cm?.purchaseDate, k, nParc, valor); }
              else { c = { acao: "parcelar", cartao: k.nome, descricao: desc, parcelas: nParc, inicio: fat }; parcs.push({ cartao_id: k.id, valor_parcela: valor, valor_primeira: null, parcelas: nParc, inicio: fat, externo: tx.id }); }
            }
            else if (custos.some((x) => x.cartao_id === k.id && Math.abs(x.valor - valor) < 0.02 && noMesCartao(x, mes))) c = { acao: "ignorar", motivo: "assinatura já cadastrada no cartão" };
            // Mesmo nome de uma conta fixa do mês (ex.: StreamYard), mesmo que em outro cartão ou com outro valor: já está nas contas.
            else if (custos.some((x) => { const w = x.item.toUpperCase().normalize("NFD").replace(/[^A-Z0-9 ]/g, "").split(/\s+/).find((p) => p.length >= 5); return !!w && tx.description.toUpperCase().includes(w) && noMesCartao(x, mes); })) c = { acao: "ignorar", motivo: "já está nas contas fixas" };
            else {
              // 1º: no mesmo cartão (até 5 dias de diferença). 2º: lançado à mão sem cartão ou em outro cartão (até 3 dias).
              // Lançado agora nesta mesma leitura (o banco às vezes manda a compra duas vezes: pendente e confirmada): só no mesmo dia ou no seguinte.
              // Entre os que batem, fica com o de nome mais parecido e data mais perto.
              const melhor = (ok: (x: (typeof manCart)[number]) => boolean) => { let bi = -1, bn = -Infinity; manCart.forEach((x, j) => { if (!ok(x)) return; const n = (x.externo === tx.id ? 100 : 0) + parecido(x.descricao || "", tx.description) * 2 - dias(x.data, data) / 3; if (n > bn) { bn = n; bi = j; } }); return bi; };
              let i = melhor((x) => x.externo === tx.id || (x.cartao_id === k.id && igual(x.valor, valor) && dias(x.data, data) <= (x.novo ? 1 : 5)));
              if (i < 0) i = melhor((x) => !x.externo && x.cartao_id !== k.id && igual(x.valor, valor) && dias(x.data, data) <= 3);
              if (i >= 0) { // Fica marcada: se o banco mandar a mesma compra de novo (pendente e depois confirmada), não duplica.
                if (!manCart[i].novo) manCart[i] = { data, valor, cartao_id: k.id, externo: null, descricao: tx.description, novo: true };
                c = { acao: "ignorar", motivo: "já lançada" }; }
              else { c = { acao: "cartao", cartao: k.nome, descricao: desc }; manCart.push({ data, valor, cartao_id: k.id, externo: null, descricao: tx.description, novo: true }); }
            }
            if (previa) { previa.push({ data, lanc: tx.date.slice(0, 10), valor, original: tx.description, cartao: k.nome, ...c }); continue; }
            if (c.acao === "parcelar") {
              const catP = catDe(desc);
              stmts.push(env.DB.prepare("INSERT INTO parcelamentos (descricao, valor_parcela, parcelas, inicio, categoria, cartao_id, data_compra, externo, revisar) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)").bind(desc, valor, c.parcelas, c.inicio, catP, k.id, data, tx.id));
              continue;
            }
            if (c.acao !== "cartao") { ignorados++; continue; }
            const cat = catDe(desc);
            stmts.push(env.DB.prepare("INSERT OR IGNORE INTO avulsos (data, grupo, descricao, valor, categoria, cartao_id, externo, revisar) VALUES (?, ?, ?, ?, ?, ?, ?, 1)").bind(data, grupoDa(cat), desc, valor, cat, k.id, tx.id));
          }
          q = r.next;
        }
      }
      // Estornos: tira a compra cancelada (gasto à vista ou parcelamento) do mesmo cartão, mesmo valor e nome parecido.
      for (const e of estornos) {
        const de90 = diaSP(new Date(new Date(e.data + "T12:00:00Z").getTime() - 120 * 864e5));
        const avs = (await env.DB.prepare("SELECT id, descricao, data, externo FROM avulsos WHERE cartao_id = ? AND abs(valor - ?) < 0.015 AND data BETWEEN ? AND ?").bind(e.k.id, e.valor, de90, e.data).all<{ id: number; descricao: string; data: string; externo: string | null }>()).results
          .map((x) => ({ ...x, nota: parecido(x.descricao, e.tx.description) })).filter((x) => x.nota >= 1).sort((a, b) => b.nota - a.nota || b.data.localeCompare(a.data));
        const pcs = avs.length ? [] : (await env.DB.prepare("SELECT id, descricao, externo FROM parcelamentos WHERE cartao_id = ? AND (abs(valor_parcela - ?) < 0.015 OR abs(valor_parcela * parcelas - ?) < 0.06) AND COALESCE(data_compra, inicio || '-01') >= ?").bind(e.k.id, e.valor, e.valor, de90).all<{ id: number; descricao: string; externo: string | null }>()).results
          .map((x) => ({ ...x, nota: parecido(x.descricao, e.tx.description) })).filter((x) => x.nota >= 1).sort((a, b) => b.nota - a.nota);
        const alvo = avs[0] ? { tipo: "avulso", ...avs[0] } : pcs[0] ? { tipo: "parcelamento", ...pcs[0] } : null;
        if (previa) { previa.push({ data: e.data, valor: e.valor, original: e.tx.description, acao: alvo ? "estorno" : "ignorar", motivo: alvo ? "tira " + alvo.descricao : "estorno sem compra no app" }); continue; }
        if (!alvo) continue;
        stmts.push(env.DB.prepare("INSERT OR IGNORE INTO ignorados_banco (externo) VALUES (?)").bind(e.tx.id));
        if (alvo.externo) stmts.push(env.DB.prepare("INSERT OR IGNORE INTO ignorados_banco (externo) VALUES (?)").bind(alvo.externo));
        if (alvo.tipo === "avulso") stmts.push(env.DB.prepare("DELETE FROM avulsos WHERE id = ?").bind(alvo.id));
        else stmts.push(env.DB.prepare("DELETE FROM pagos_parc WHERE parc_id = ?").bind(alvo.id), env.DB.prepare("DELETE FROM parcelamentos WHERE id = ?").bind(alvo.id));
        stmts.push(env.DB.prepare("INSERT OR IGNORE INTO estornos_banco (externo, data, valor, texto, apagado, quando) VALUES (?, ?, ?, ?, ?, ?)").bind(e.tx.id, e.data, e.valor, e.tx.description.replace(/\s+\*/g, "*").replace(/\s+\..*$/, "").replace(/\s{2,}.*$/, "").slice(0, 80), alvo.descricao, quando));
      }
    }
    // 6) Investimentos (fora o Cofrinho do PicPay): guarda o saldo do dia de cada um.
    if (!previa) {
      const nomeConta = new Map<string, string>();
      for (const it of itens) { const c = (await pluggy<{ results: { name?: string; type: string }[] }>(`/accounts?itemId=${encodeURIComponent(it)}`, apiKey).catch(() => ({ results: [] }))).results.find((x) => x.type === "BANK"); if (c?.name) nomeConta.set(it, c.name); }
      const lidos = (await Promise.all(itens.map((it) => pluggy<{ results: any[] }>(`/investments?itemId=${encodeURIComponent(it)}`, apiKey).then((r) => r.results.map((x) => ({ ...x, itemId: it }))).catch(() => [])))).flat()
        .filter((x) => !/PICPAY/i.test(x.name || "") && x.status !== "TOTAL_WITHDRAWAL");
      const inv: D1PreparedStatement[] = [];
      for (const x of lidos) {
        const saldo = Math.round((x.balance ?? x.amount ?? 0) * 100) / 100, data = x.date ? diaSP(new Date(x.date)) : diaSP();
        const onde = (nomeConta.get(x.itemId) || x.institution?.name || "").replace(/^XP$/i, "XP / Rico");
        inv.push(env.DB.prepare("INSERT INTO investimentos (id, nome, tipo, onde, quantidade, preco, saldo, data, custo, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET nome = excluded.nome, tipo = excluded.tipo, onde = excluded.onde, quantidade = excluded.quantidade, preco = excluded.preco, saldo = excluded.saldo, data = excluded.data, ativo = 1, custo = COALESCE(investimentos.custo, excluded.custo)")
          .bind(x.id, String(x.code || x.name || "Investimento").slice(0, 80), x.subtype || x.type || null, onde || null, x.quantity ?? null, x.value ?? null, saldo, data, x.amountOriginal ?? null));
        inv.push(env.DB.prepare("INSERT OR REPLACE INTO invest_hist (inv_id, data, saldo) VALUES (?, ?, ?)").bind(x.id, data, saldo));
      }
      if (lidos.length) inv.push(env.DB.prepare(`UPDATE investimentos SET ativo = 0 WHERE id NOT LIKE 'manual-%' AND id NOT IN (${lidos.map(() => "?").join(",")})`).bind(...lidos.map((x) => x.id)));
      if (inv.length) await env.DB.batch(inv).catch(() => null);
    }
    // 4) Rendimento do Cofrinho: o saldo real (CDBs do PicPay) menos o que o app já soma vira um lançamento de rendimento do dia.
    if (!previa) {
      const inv = (await Promise.all(itens.map((it) => pluggy<{ results: { name?: string; balance?: number; amount?: number; date?: string }[] }>(`/investments?itemId=${encodeURIComponent(it)}`, apiKey).then((r) => r.results).catch(() => null)))).flat();
      const picpay = inv.filter((x) => x && /PICPAY/i.test(x.name || ""));
      if (picpay.length && !inv.includes(null)) {
        const real = Math.round(picpay.reduce((t, x) => t + (x!.balance ?? x!.amount ?? 0), 0) * 100) / 100;
        const hoje = diaSP(), chave = `rend-picpay-${hoje}`;
        // O saldo do banco chega com atraso: compara só com os movimentos de antes da data do saldo (rendimentos anteriores sempre contam).
        const datas = picpay.filter((x) => (x!.balance ?? 0) > 0 && x!.date).map((x) => diaSP(new Date(x!.date!)));
        const dataSaldo = datas.length ? datas.sort()[datas.length - 1] : hoje;
        const noApp = (await env.DB.prepare("SELECT COALESCE(SUM(valor),0) v FROM reservas WHERE lower(banco) = 'picpay' AND COALESCE(externo,'') <> ? AND (rendimento = 1 OR data < ?)").bind(chave, dataSaldo).first<{ v: number }>())!.v;
        const dif = Math.round((real - noApp) * 100) / 100;
        // Recalculado a cada sincronização do dia: não conta como lançamento novo.
        const rend: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM reservas WHERE externo = ?").bind(chave)];
        if (real > 0 && Math.abs(dif) >= 0.01) rend.push(env.DB.prepare("INSERT INTO reservas (data, local, valor, meta_id, tipo, banco, rendimento, externo) VALUES (?, 'Cofrinho · PicPay', ?, ?, 'cofrinho', 'PicPay', 1, ?)").bind(hoje, dif, metaPadrao, chave));
        await env.DB.batch(rend);
      }
    }
    // Situação de cada banco conectado (para avisar quando um desconecta).
    if (!previa) {
      const estado = await Promise.all(itens.map(async (it) => {
        const r = await fetch(API + "/items/" + it, { headers: { "X-API-KEY": apiKey } }).catch(() => null);
        const j: any = r && r.ok ? await r.json().catch(() => null) : null;
        const ac = await pluggy<{ results: { name?: string; type: string }[] }>("/accounts?itemId=" + encodeURIComponent(it), apiKey).catch(() => null);
        const nomeBanco = ac?.results.find((x) => x.type === "BANK")?.name || ac?.results[0]?.name;
        return { banco: nomeBanco || j?.connector?.name || "Banco", situacao: j?.status || (r ? "ERRO " + r.status : "SEM RESPOSTA"), exec: j?.executionStatus || null, atualizado: j?.lastUpdatedAt || null };
      }));
      await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('pluggy_itens', ?)").bind(JSON.stringify(estado)).run().catch(() => null);
    }
    // Correções (data da compra de parcelamentos) não contam como lançamento novo.
    for (let i = 0; i < ajustes.length; i += 50) await env.DB.batch(ajustes.slice(i, i + 50));
    for (let i = 0; i < stmts.length; i += 50) {
      const res = await env.DB.batch(stmts.slice(i, i + 50));
      novos += res.reduce((t, x) => t + (x.meta.changes || 0), 0);
    }
    return fim({ ok: true, novos, ignorados, quando, ...(previa ? { saldos: [...contas.results.map((c: any) => ({ tipo: c.type, nome: c.name, saldo: c.balance })), ...(await Promise.all(itens.map((it) => pluggy<{ results: any[] }>(`/investments?itemId=${it}`, apiKey).then((r) => r.results.map((x) => ({ tipo: "INVEST " + x.type, nome: x.name, saldo: x.balance ?? x.amount, data: x.date, ...(/PICPAY/i.test(x.name || "") ? {} : { bruto: x }) }))).catch(() => [])))).flat()], diag: await Promise.all(itens.map(async (it, i) => { const r = await fetch(`${API}/items/${it}`, { headers: { "X-API-KEY": apiKey } }); const j: any = r.ok ? await r.json() : null; return { n: i + 1, fim: it.slice(-6), status: r.status, banco: j?.connector?.name, situacao: j?.status, atualizado: j?.lastUpdatedAt, exec: j?.executionStatus, prox: j?.nextAutoSyncAt }; })) } : {}) } as Resultado);
  } catch (e) {
    return fim({ ok: false, novos: 0, ignorados: 0, erro: (e as Error).message.slice(0, 300), quando });
  }
}
