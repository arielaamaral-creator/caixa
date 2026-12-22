import { calcular, custoNoMes, encerrarEm, parcelaDoMes, restante, mesesEntre, categorizar, categoriaValida, grupoDa, CATEGORIAS, type Avulso, type Custo, type Entrada, type Parcelamento } from "./calc";
import { pagina, ENTRAR } from "./pagina";
import { mcp } from "./mcp";
import { conversar, transcrever, hojeSP, jaLancado, type Imagem } from "./assistente";
import { veredito } from "./veredito";
import { enviarResumo } from "./email";
import { sincronizar, chaveCat } from "./pluggy";
import { extras, apiPlanejar, catDoCusto, catDaParcela, cartaoOuNulo, formaOuNula, contaOuNula, competenciaCom, entradaFixaAtiva, type CartaoDias, type EntradaFixa } from "./planejar";
import ICONE_192 from "./icones/icone-192.png";
import ICONE_512 from "./icones/icone-512.png";
import ICONE_APPLE from "./icones/apple-touch-icon.png";
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// App instalavel (PWA): manifesto, icones e service worker ficam fora da senha,
// porque o celular busca esses arquivos sem o cookie de sessao.
const MANIFESTO = JSON.stringify({
  name: "Caixa",
  short_name: "Caixa",
  description: "Finanças pessoais: entradas, contas, dívidas e assistente de voz.",
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone",
  orientation: "portrait",
  background_color: "#ebebe9",
  theme_color: "#ebebe9",
  lang: "pt-BR",
  icons: [
    { src: "/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
    { src: "/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
  ],
});
// Sem cache offline de proposito: os numeros sempre vem do servidor.
const SW = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});`;
const PUBLICOS: Record<string, [BodyInit, string]> = {
  "/manifest.webmanifest": [MANIFESTO, "application/manifest+json"],
  "/sw.js": [SW, "text/javascript; charset=utf-8"],
  "/icone-192.png": [ICONE_192, "image/png"],
  "/icone-512.png": [ICONE_512, "image/png"],
  "/apple-touch-icon.png": [ICONE_APPLE, "image/png"],
};

export interface Env {
  DB: D1Database;
  NOME?: string;           // seu nome (wrangler.toml [vars])
  IA?: string;             // botão do topo: claude, chatgpt, gemini ou nenhuma
  CAIXA_SENHA: string;     // senha para entrar
  SESSAO_SEGREDO: string;  // assina o cookie de sessao
  INGEST_TOKEN?: string;   // opcional: header x-ingest-token para importar extrato (POST /api/importar)
  ANTHROPIC_API_KEY: string; // assistente (POST /api/assistente)
  AI: Ai;                  // Workers AI: audio do assistente vira texto
  PLUGGY_CLIENT_ID?: string;     // opcional: seu banco via Meu Pluggy (Open Finance)
  PLUGGY_CLIENT_SECRET?: string;
  PLUGGY_ITEM_ID?: string;
  MCP_SEGREDO?: string;    // opcional: conector da IA em /mcp/<segredo> (o app também cria um em Ajustes)
  RESEND_API_KEY?: string; // opcional: email do resumo do mês (resend.com)
  RESEND_DE?: string;      // opcional: remetente, se você tiver domínio no Resend
}

// Configurações guardadas no banco (tabela config), editáveis em Ajustes.
async function lerCfg(env: Env, chave: string): Promise<string | null> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave = ?").bind(chave).first<{ valor: string }>().catch(() => null);
  return r ? r.valor : null;
}
async function gravarCfg(env: Env, chave: string, valor: string | null): Promise<void> {
  if (valor === null) await env.DB.prepare("DELETE FROM config WHERE chave = ?").bind(chave).run();
  else await env.DB.prepare("INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").bind(chave, valor).run();
}
const IAS_VALIDAS = ["claude", "chatgpt", "gemini", "interno", "nenhuma"];
// O segredo criado pelo app (Ajustes) vale no lugar do MCP_SEGREDO do wrangler.
const segredoConector = async (env: Env) => (await lerCfg(env, "mcp_segredo")) || env.MCP_SEGREDO || null;
const chaveResend = async (env: Env) => env.RESEND_API_KEY || (await lerCfg(env, "resend_key")) || undefined;
// Soma delta ao orçamento da categoria a partir do mês (inclusive), mantendo os meses seguintes coerentes.
async function moverOrcamento(env: Env, cat: string, desde: string, delta: number) {
  const atual = await env.DB.prepare("SELECT valor FROM orcamento WHERE categoria = ? AND mes <= ? ORDER BY mes DESC LIMIT 1").bind(cat, desde).first<{ valor: number }>();
  const temDepois = await env.DB.prepare("SELECT 1 AS x FROM orcamento WHERE categoria = ? AND mes > ? LIMIT 1").bind(cat, desde).first();
  if (!atual && !temDepois) return; // categoria sem orçamento: nada a mover
  await env.DB.prepare("INSERT OR IGNORE INTO orcamento (mes, categoria, valor) VALUES (?, ?, ?)").bind(desde, cat, atual ? atual.valor : 0).run();
  await env.DB.prepare("UPDATE orcamento SET valor = MAX(0, ROUND(valor + ?, 2)) WHERE categoria = ? AND mes >= ?").bind(delta, cat, desde).run();
}
const mesSeguinte = (m: string) => { const [y, n] = m.split("-").map(Number); return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, "0")}`; };
// A conta fixa faz parte do limite da categoria: ao criar, apagar, mudar valor, período ou categoria,
// o limite acompanha (só do mês atual em diante; meses passados ficam como estavam).
async function orcamentoSegue(env: Env, antes: Custo[], depois: Custo[]) {
  const agora = hojeSP().slice(0, 7);
  const deltas = new Map<string, number>(); // "categoria|mes" -> quanto somar desse mês em diante
  const marcar = (c: Custo, sinal: number) => {
    if (c.anual) return;
    const ini = [c.inicio || agora, agora].sort()[1];
    if (c.fim && c.fim < ini) return;
    const v = (Number(c.valor) || 0) * sinal, cat = catDoCusto(c);
    const k1 = `${cat}|${ini}`; deltas.set(k1, (deltas.get(k1) || 0) + v);
    if (c.fim) { const k2 = `${cat}|${mesSeguinte(c.fim)}`; deltas.set(k2, (deltas.get(k2) || 0) - v); }
  };
  antes.forEach((c) => marcar(c, -1));
  depois.forEach((c) => marcar(c, 1));
  for (const [k, v] of [...deltas].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (Math.abs(v) < 0.005) continue;
    const [cat, m] = k.split("|");
    await moverOrcamento(env, cat, m, Math.round(v * 100) / 100);
  }
}
const mesAnterior = (m: string) => { const [y, mm] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mm - 2, 1)); return d.toISOString().slice(0, 7); };

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const COOKIE = "caixa_sessao";
const SESSAO_DIAS = 180;

async function igual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const va = new Uint8Array(x), vb = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < va.length; i++) d |= va[i] ^ vb[i];
  return d === 0;
}

async function assinar(segredo: string, texto: string): Promise<string> {
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(texto));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c]!);
}

async function sessaoValida(req: Request, env: Env): Promise<boolean> {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return igual(sig, await assinar(env.SESSAO_SEGREDO, exp));
}

const json = (dado: unknown, status = 200) =>
  new Response(JSON.stringify(dado), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const html = (corpo: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(corpo, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...extra } });
const erro = (msg: string, status = 400) => json({ erro: msg }, status);

function mesesAntes(mes: string, n: number): string[] {
  const [y, m] = mes.split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

async function resumo(env: Env, mes: string) {
  // Compra no cartão conta no mês em que a fatura é paga (até 2 meses depois da compra).
  const janela = mesesAntes(mes, 3);
  const [custos, pagos, avulsosJanela, entradas, parcs, pagosParc, sync, cartoes, fixasEnt, recebidas, parcValor] = await Promise.all([
    env.DB.prepare("SELECT * FROM custos ORDER BY COALESCE(dia, 99), item").all<Custo>(),
    env.DB.prepare("SELECT custo_id FROM pagos WHERE mes = ?").bind(mes).all<{ custo_id: number }>(),
    env.DB.prepare("SELECT * FROM avulsos WHERE substr(data, 1, 7) IN (?, ?, ?) ORDER BY data DESC, id DESC").bind(...janela).all<Avulso>(),
    env.DB.prepare("SELECT * FROM entradas WHERE substr(data, 1, 7) = ? ORDER BY data DESC, id DESC").bind(mes).all<Entrada>(),
    env.DB.prepare("SELECT * FROM parcelamentos ORDER BY inicio IS NULL, inicio, COALESCE(dia, 99), descricao").all<Parcelamento>(),
    env.DB.prepare("SELECT mes, parc_id FROM pagos_parc").all<{ mes: string; parc_id: number }>(),
    env.DB.prepare("SELECT valor FROM config WHERE chave = 'pluggy_sync'").first<{ valor: string }>().catch(() => null),
    env.DB.prepare("SELECT * FROM cartoes").all<CartaoDias>(),
    env.DB.prepare("SELECT * FROM entradas_fixas ORDER BY COALESCE(dia, 99), descricao").all<EntradaFixa>(),
    env.DB.prepare("SELECT entrada_id FROM recebidas WHERE mes = ?").bind(mes).all<{ entrada_id: number }>(),
    env.DB.prepare("SELECT * FROM parcelas_valor").all<{ parc_id: number; mes: string; valor: number }>().catch(() => ({ results: [] as { parc_id: number; mes: string; valor: number }[] })),
  ]);
  // Parcela com valor diferente num mês específico (o banco às vezes cobra centavos a mais ou a menos).
  const valorExato = new Map(parcValor.results.map((x) => [`${x.parc_id}|${x.mes}`, x.valor]));
  const doMes = (p: Parcelamento, m: string) => {
    const x = parcelaDoMes(p, m);
    const v = valorExato.get(`${p.id}|${m}`);
    return x && v !== undefined ? { ...x, valor: v } : x;
  };
  const competencia = competenciaCom(cartoes.results);
  const avulsos = { results: avulsosJanela.results.filter((a) => competencia(a) === mes) };
  // Entradas fixas (salários): contam todo mês como previstas; marca quando cair.
  const recSet = new Set(recebidas.results.map((r) => r.entrada_id));
  const fixasMes = fixasEnt.results.filter((x) => entradaFixaAtiva(x, mes)).map((x) => ({ ...x, recebida: recSet.has(x.id) }));
  const comoEntrada = (m: string) => (x: EntradaFixa): Entrada => ({ id: -x.id, data: `${m}-${String(x.dia ?? 1).padStart(2, "0")}`, descricao: x.descricao, valor: x.valor });
  const pagosSet = new Set(pagos.results.map((p) => p.custo_id));
  // Conta fixa com `inicio` so entra a partir daquele mes.
  const ativa = (c: Custo, m: string) => custoNoMes(c, m);
  const custosTodos = custos.results.map((c) => ({ ...c, pago: pagosSet.has(c.id) }));
  const listaCustos = custosTodos.filter((c) => ativa(c, mes));
  const pagasDe = (id: number) => pagosParc.results.filter((x) => x.parc_id === id);
  const parcelasMes = parcs.results
    .map((p) => doMes(p, mes))
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .map((x) => { const p = parcs.results.find((k) => k.id === x.id)!; return { ...x, pago: pagasDe(x.id).some((k) => k.mes === mes), categoria: catDaParcela(p), cartao_id: p.cartao_id ?? null, forma: (p as any).forma ?? null, data_compra: p.data_compra ?? null, inicio: p.inicio }; });
  // Lista de dividas: quantas parcelas ja foram marcadas pagas e quanto falta.
  const dividas = parcs.results.map((p) => {
    const marcadas = pagasDe(p.id).filter((k) => p.inicio && mesesEntre(p.inicio, k.mes) >= 0 && mesesEntre(p.inicio, k.mes) < p.parcelas);
    // Mês passado ou atual: conta o que foi marcado até aquele mês. Mês futuro: supõe pagas as parcelas dos meses ANTERIORES (a do mês ainda está por pagar).
    const ateMes = marcadas.filter((k) => k.mes <= mes).length;
    const previstas = p.inicio ? Math.min(Math.max(mesesEntre(p.inicio, mes), 0), p.parcelas) : 0;
    const futuro = mes > hojeSP().slice(0, 7);
    const pagas = futuro ? Math.max(marcadas.length, previstas) : ateMes;
    const nMes = p.inicio ? mesesEntre(p.inicio, mes) + 1 : 0; // número da parcela que cai neste mês
    return { ...p, pagas, nMes, previsto: futuro && pagas > marcadas.length, falta: restante(p, pagas) };
  });
  // Sem categoria escolhida, a categoria sai da descricao (regra melhora = vale pro passado).
  const listaAvulsos = avulsos.results.map((a) => ({ ...a, categoria: categoriaValida(a.categoria) ?? categorizar(a.descricao, a.grupo) }));
  const caixa = calcular(listaCustos, listaAvulsos, entradas.results.concat(fixasMes.map(comoEntrada(mes))), parcelasMes);
  const aReceber = fixasMes.filter((x) => !x.recebida).reduce((t, x) => t + x.valor, 0);

  // Ultimos 4 meses: entradas e avulsos de cada mes, fixas de hoje, parcelas daquele mes.
  const meses = mesesAntes(mes, 4);
  const amplo = mesesAntes(mes, 6);
  const ph = (xs: string[]) => xs.map(() => "?").join(",");
  const [ha, he] = await Promise.all([
    env.DB.prepare(`SELECT * FROM avulsos WHERE substr(data, 1, 7) IN (${ph(amplo)})`).bind(...amplo).all<Avulso>(),
    env.DB.prepare(`SELECT * FROM entradas WHERE substr(data, 1, 7) IN (${ph(meses)})`).bind(...meses).all<Entrada>(),
  ]);
  const historico = meses.map((m) => {
    const pm = parcs.results.map((p) => doMes(p, m)).filter((x): x is NonNullable<typeof x> => x !== null);
    const es = he.results.filter((e) => e.data.startsWith(m)).concat(fixasEnt.results.filter((x) => entradaFixaAtiva(x, m)).map(comoEntrada(m)));
    const c = calcular(custosTodos.filter((k) => ativa(k, m)), ha.results.filter((a) => competencia(a) === m), es, pm);
    return { mes: m, temDados: es.length > 0, entrou: c.entrou, saiu: c.saiu, sobra: c.sobra };
  });

  const banco = { conectado: !!(env.PLUGGY_CLIENT_ID && env.PLUGGY_CLIENT_SECRET && env.PLUGGY_ITEM_ID), ultima: sync ? JSON.parse(sync.valor) : null };
  const plano = await extras(env, mes, listaCustos, listaAvulsos, parcs.results, parcelasMes, caixa);
  // Compra no cartão só está paga quando a fatura daquele cartão foi paga.
  const faturaAberta = new Set(plano.cartoes.filter((k) => !k.pago).map((k) => k.id));
  const avAberto = listaAvulsos.filter((a) => a.cartao_id && faturaAberta.has(a.cartao_id)).reduce((t, a) => t + a.valor, 0);
  caixa.pago -= avAberto;
  caixa.aPagar += avAberto;
  // O que chegou do banco e ainda não foi revisado.
  const [rvA, rvE, rvP, rvX, itensCfg] = await Promise.all([
    env.DB.prepare("SELECT id, data, descricao, valor, categoria, cartao_id FROM avulsos WHERE revisar = 1 ORDER BY data DESC").all<any>().catch(() => ({ results: [] as any[] })),
    env.DB.prepare("SELECT id, data, descricao, valor FROM entradas WHERE revisar = 1 ORDER BY data DESC").all<any>().catch(() => ({ results: [] as any[] })),
    env.DB.prepare("SELECT id, data_compra AS data, descricao, valor_parcela AS valor, parcelas, inicio, categoria, cartao_id FROM parcelamentos WHERE revisar = 1 ORDER BY id DESC").all<any>().catch(() => ({ results: [] as any[] })),
    env.DB.prepare("SELECT externo AS id, data, valor, texto AS descricao, apagado FROM estornos_banco ORDER BY data DESC").all<any>().catch(() => ({ results: [] as any[] })),
    lerCfg(env, "pluggy_itens"),
  ]);
  const novosBanco = [
    ...rvA.results.map((x: any) => ({ ...x, tipo: "avulso", categoria: categoriaValida(x.categoria) ?? categorizar(x.descricao) })),
    ...rvE.results.map((x: any) => ({ ...x, tipo: "entrada" })),
    ...rvP.results.map((x: any) => ({ ...x, tipo: "parcelamento", categoria: categoriaValida(x.categoria) ?? categorizar(x.descricao) })),
    ...rvX.results.map((x: any) => ({ ...x, tipo: "estorno" })),
  ];
  let bancosItens: unknown = null;
  try { bancosItens = itensCfg ? JSON.parse(itensCfg) : null; } catch { bancosItens = null; }
  // Investimentos: saldo de hoje, variação no mês (contra o último saldo antes do mês) e lucro (se você informou quanto pagou).
  const invLista = (await env.DB.prepare("SELECT * FROM investimentos WHERE ativo = 1 ORDER BY saldo DESC").all<{ id: string; nome: string; tipo: string | null; onde: string | null; quantidade: number | null; preco: number | null; saldo: number; data: string; custo: number | null }>().catch(() => ({ results: [] as any[] }))).results;
  const invHist = invLista.length ? (await env.DB.prepare("SELECT inv_id, data, saldo FROM invest_hist ORDER BY data").all<{ inv_id: string; data: string; saldo: number }>().catch(() => ({ results: [] as any[] }))).results : [];
  const investimentos = invLista.map((x) => {
    const h = invHist.filter((y) => y.inv_id === x.id);
    const antes = h.filter((y) => y.data < mes + "-01").pop();
    const primeiro = h[0];
    return { ...x, varMes: antes ? Math.round((x.saldo - antes.saldo) * 100) / 100 : null, desde: primeiro ? primeiro.data : x.data, varDesde: primeiro ? Math.round((x.saldo - primeiro.saldo) * 100) / 100 : 0, lucro: x.custo != null ? Math.round((x.saldo - x.custo) * 100) / 100 : null };
  });
  const saida = { mes, caixa, banco: { ...banco, itens: bancosItens }, novosBanco, investimentos, categorias: CATEGORIAS, custos: listaCustos, custosTodos, avulsos: listaAvulsos, gastosDoDia: avulsosJanela.results.filter((a) => a.data.startsWith(mes)), entradas: entradas.results, entradasFixas: fixasMes, entradasFixasTodas: fixasEnt.results, aReceber, historico, parcelas: parcelasMes, dividas, ...plano };
  return { ...saida, veredito: veredito(saida, mes === hojeSP().slice(0, 7)) };
}

// Guarda a categoria escolhida para os próximos lançamentos do banco com nome parecido.
async function aprender(env: Env, descricao: string, categoria: string) {
  const ks = chaveCat(descricao);
  if (ks.length) await env.DB.batch(ks.map((k) => env.DB.prepare("INSERT OR REPLACE INTO cat_aprendida (chave, categoria) VALUES (?, ?)").bind(k, categoria))).catch(() => null);
}

async function corpo(req: Request): Promise<Record<string, unknown>> {
  try { return (await req.json()) as Record<string, unknown>; } catch { return {}; }
}

function validarCusto(b: Record<string, unknown>) {
  const grupo = b.grupo === "operacao" || b.grupo === "pessoal" ? b.grupo : null;
  const item = typeof b.item === "string" ? b.item.trim().slice(0, 80) : "";
  const valor = Number(b.valor);
  const dia = b.dia === null || b.dia === "" || b.dia === undefined ? null : Number(b.dia);
  if (!grupo || !item || !Number.isFinite(valor) || valor < 0 || valor > 1e7) return null;
  if (dia !== null && (!Number.isInteger(dia) || dia < 1 || dia > 31)) return null;
  const inicio = typeof b.inicio === "string" && MES.test(b.inicio) ? b.inicio : null;
  const fim = typeof b.fim === "string" && MES.test(b.fim) ? b.fim : null;
  const categoria = categoriaValida(b.categoria);
  const cartao_id = cartaoOuNulo(b.cartao_id);
  const anual = b.anual === true || b.anual === 1 || b.anual === "1" ? 1 : 0;
  if (anual && !inicio) return null;
  const resN = Number(b.res_parcelas);
  const res_parcelas = anual && Number.isInteger(resN) && resN >= 1 && resN <= 60 ? resN : null;
  const res_inicio = res_parcelas && typeof b.res_inicio === "string" && MES.test(b.res_inicio) ? b.res_inicio : res_parcelas ? inicio : null;
  return { grupo, item, valor, dia, inicio, fim, categoria, cartao_id, forma: formaOuNula(b.forma, cartao_id), conta: contaOuNula(b.conta, cartao_id), anual, res_parcelas, res_inicio };
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const p = url.pathname;
  const metodo = req.method;

  // Ajustes: IA do botão, conector e email do resumo.
  if (p === "/api/ajustes" && metodo === "GET") {
    await gravarCfg(env, "origem", url.origin); // o email do dia 1º usa para o link
    const seg = await segredoConector(env);
    return json({
      ia: (await lerCfg(env, "ia")) || env.IA || "claude",
      email: await lerCfg(env, "email_resumo"),
      resend: !!(await chaveResend(env)),
      interno: !!env.ANTHROPIC_API_KEY,
      conversa: await lerCfg(env, "ia_conversa"),
      conector: seg ? `${url.origin}/mcp/${seg}` : null,
    });
  }
  if (p === "/api/ajustes" && metodo === "POST") {
    const b = await corpo(req);
    if (b.ia !== undefined) {
      if (!IAS_VALIDAS.includes(String(b.ia))) return erro("IA inválida.");
      await gravarCfg(env, "ia", String(b.ia));
    }
    if (b.conversa !== undefined) {
      const c = String(b.conversa || "").trim();
      // Só links de conversa das IAs (nada de outros sites no botão).
      if (c && !/^https:\/\/(claude\.ai\/(chat|project)\/[\w-]+|chatgpt\.com\/(c|g)\/[\w-]+|gemini\.google\.com\/app\/[\w-]+)/.test(c)) return erro("Cole o link de uma conversa do Claude, ChatGPT ou Gemini (ex.: https://claude.ai/chat/...).");
      await gravarCfg(env, "ia_conversa", c.slice(0, 300) || null);
    }
    if (b.resend !== undefined) {
      const k = String(b.resend || "").trim();
      if (k && !/^re_[A-Za-z0-9_]{10,}$/.test(k)) return erro("Essa chave não parece do Resend (começa com re_).");
      await gravarCfg(env, "resend_key", k || null);
    }
    if (b.email !== undefined) {
      const e = String(b.email || "").trim().slice(0, 120);
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return erro("Esse email não parece certo.");
      await gravarCfg(env, "email_resumo", e || null);
    }
    return json({ ok: true });
  }
  if (p === "/api/conector/novo" && metodo === "POST") {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const seg = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await gravarCfg(env, "mcp_segredo", seg);
    return json({ conector: `${url.origin}/mcp/${seg}` });
  }
  if (p === "/api/resumo-email/teste" && metodo === "POST") {
    const para = await lerCfg(env, "email_resumo");
    if (!para) return erro("Salve o seu email primeiro.");
    const chave = await chaveResend(env);
    if (!chave) return erro("Falta colar a chave do Resend.");
    const m = mesAnterior(hojeSP().slice(0, 7));
    try { await enviarResumo({ ...env, RESEND_API_KEY: chave }, para, await resumo(env, m), `${url.origin}/#fechamento`); } catch (e) { return erro((e as Error).message); }
    return json({ ok: true });
  }

  if (p === "/api/resumo" && metodo === "GET") {
    const mes = url.searchParams.get("mes") || "";
    if (!MES.test(mes)) return erro("Mês inválido. Use AAAA-MM.");
    return json(await resumo(env, mes));
  }

  if (p === "/api/sincronizar" && metodo === "POST") return json(await sincronizar(env, { faturas: async (m: string) => ((await resumo(env, m)) as any).cartoes.map((k: any) => ({ id: k.id, nome: k.nome, total: k.total })) }));

  if (p === "/api/custos" && metodo === "POST") {
    const b = await corpo(req);
    const c = validarCusto(b);
    if (!c) return erro("Preencha nome, grupo e um valor válido. Dia de vencimento vai de 1 a 31. Conta anual precisa do mês da cobrança.");
    if (b.id) {
      const mesmos = "SELECT * FROM custos WHERE id = ? OR lower(item) = (SELECT lower(item) FROM custos WHERE id = ?) OR lower(item) = lower(?)";
      const antes = (await env.DB.prepare(mesmos).bind(Number(b.id), Number(b.id), c.item).all<Custo>()).results;
      await env.DB.prepare("UPDATE custos SET grupo = ?, item = ?, valor = ?, dia = ?, inicio = ?, fim = ?, categoria = ?, cartao_id = ?, forma = ?, conta = ?, anual = ?, res_parcelas = ?, res_inicio = ?, exemplo = 0 WHERE id = ?").bind(c.grupo, c.item, c.valor, c.dia, c.inicio, c.fim, c.categoria, c.cartao_id, c.forma, c.conta, c.anual, c.res_parcelas, c.res_inicio, Number(b.id)).run();
      // Mesma conta em outros períodos (ex.: mudou o pagamento a partir de um mês): grupo e categoria andam juntos.
      await env.DB.prepare("UPDATE custos SET grupo = ?, categoria = ? WHERE id <> ? AND lower(item) = lower(?)").bind(c.grupo, c.categoria, Number(b.id), c.item).run();
      const depois = (await env.DB.prepare(mesmos).bind(Number(b.id), Number(b.id), c.item).all<Custo>()).results;
      await orcamentoSegue(env, antes, depois);
    } else {
      const novo = await env.DB.prepare("INSERT INTO custos (grupo, item, valor, dia, inicio, fim, categoria, cartao_id, forma, conta, anual, res_parcelas, res_inicio) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *").bind(c.grupo, c.item, c.valor, c.dia, c.inicio, c.fim, c.categoria, c.cartao_id, c.forma, c.conta, c.anual, c.res_parcelas, c.res_inicio).first<Custo>();
      if (novo) await orcamentoSegue(env, [], [novo]);
    }
    return json({ ok: true });
  }

  const delCusto = p.match(/^\/api\/custos\/(\d+)$/);
  if (delCusto && metodo === "DELETE") {
    const velho = await env.DB.prepare("SELECT * FROM custos WHERE id = ?").bind(Number(delCusto[1])).first<Custo>();
    if (velho) {
      // Já teve mês pago (marcado na conta ou pela fatura do cartão): só para de contar daí em diante.
      const pg = (await env.DB.prepare("SELECT mes FROM pagos WHERE custo_id = ? UNION SELECT mes FROM faturas_pagas WHERE cartao_id = ?").bind(velho.id, velho.cartao_id ?? -1).all<{ mes: string }>()).results.map((x) => x.mes);
      const fim = encerrarEm(velho, pg);
      if (fim) {
        await env.DB.batch([
          env.DB.prepare("UPDATE custos SET fim = ? WHERE id = ?").bind(fim, velho.id),
          env.DB.prepare("DELETE FROM pagos WHERE custo_id = ? AND mes > ?").bind(velho.id, fim),
        ]);
        await orcamentoSegue(env, [velho], [{ ...velho, fim }]);
        return json({ ok: true, fim });
      }
      await orcamentoSegue(env, [velho], []);
    }
    await env.DB.batch([
      env.DB.prepare("DELETE FROM pagos WHERE custo_id = ?").bind(Number(delCusto[1])),
      env.DB.prepare("DELETE FROM custos WHERE id = ?").bind(Number(delCusto[1])),
    ]);
    return json({ ok: true });
  }

  if (p === "/api/custos/exemplos" && metodo === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM pagos WHERE custo_id IN (SELECT id FROM custos WHERE exemplo = 1)"),
      env.DB.prepare("DELETE FROM custos WHERE exemplo = 1"),
    ]);
    return json({ ok: true });
  }

  if (p === "/api/pago" && metodo === "POST") {
    const b = await corpo(req);
    if (!MES.test(String(b.mes)) || !Number.isInteger(Number(b.custo_id))) return erro("Pedido inválido.");
    const q = b.pago
      ? "INSERT OR IGNORE INTO pagos (mes, custo_id) VALUES (?, ?)"
      : "DELETE FROM pagos WHERE mes = ? AND custo_id = ?";
    await env.DB.prepare(q).bind(String(b.mes), Number(b.custo_id)).run();
    return json({ ok: true });
  }

  if (p === "/api/parcelamentos" && metodo === "POST") {
    const b = await corpo(req);
    const descricao = typeof b.descricao === "string" ? b.descricao.trim().slice(0, 80) : "";
    const valor = Number(b.valor_parcela);
    const primeira = b.valor_primeira === null || b.valor_primeira === "" || b.valor_primeira === undefined ? null : Number(b.valor_primeira);
    const parcelas = Number(b.parcelas ?? 1);
    const inicio = b.inicio === null || b.inicio === "" || b.inicio === undefined ? null : String(b.inicio);
    const dia = b.dia === null || b.dia === "" || b.dia === undefined ? null : Number(b.dia);
    const nota = typeof b.nota === "string" && b.nota.trim() ? b.nota.trim().slice(0, 300) : null;
    if (!descricao || !Number.isFinite(valor) || valor < 0 || valor > 1e7) return erro("Preencha o nome e o valor da parcela.");
    if (primeira !== null && (!Number.isFinite(primeira) || primeira < 0 || primeira > 1e7)) return erro("Valor da 1ª parcela inválido.");
    if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 240) return erro("Número de parcelas vai de 1 a 240.");
    if (inicio !== null && !MES.test(inicio)) return erro("Mês da 1ª parcela inválido.");
    if (dia !== null && (!Number.isInteger(dia) || dia < 1 || dia > 31)) return erro("Dia de vencimento vai de 1 a 31.");
    const categoria = categoriaValida(b.categoria) ?? (b.auto_categoria ? categorizar(descricao) : null);
    const cartao = cartaoOuNulo(b.cartao_id);
    const forma = formaOuNula(b.forma, cartao);
    const conta = contaOuNula(b.conta, cartao);
    const dataCompra = typeof b.data_compra === "string" && DATA.test(b.data_compra) ? b.data_compra : null;
    if (b.id) {
      await env.DB.prepare("UPDATE parcelamentos SET descricao = ?, valor_parcela = ?, valor_primeira = ?, parcelas = ?, inicio = ?, dia = ?, nota = ?, categoria = ?, cartao_id = ?, forma = ?, conta = ?, data_compra = ? WHERE id = ?")
        .bind(descricao, valor, primeira, parcelas, inicio, dia, nota, categoria, cartao, forma, conta, dataCompra, Number(b.id)).run();
    } else {
      await env.DB.prepare("INSERT INTO parcelamentos (descricao, valor_parcela, valor_primeira, parcelas, inicio, dia, nota, categoria, cartao_id, forma, conta, data_compra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(descricao, valor, primeira, parcelas, inicio, dia, nota, categoria, cartao, forma, conta, dataCompra).run();
    }
    return json({ ok: true });
  }

  const delParc = p.match(/^\/api\/parcelamentos\/(\d+)$/);
  if (delParc && metodo === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO ignorados_banco (externo) SELECT externo FROM parcelamentos WHERE id = ? AND externo IS NOT NULL").bind(Number(delParc[1])),
      env.DB.prepare("DELETE FROM pagos_parc WHERE parc_id = ?").bind(Number(delParc[1])),
      env.DB.prepare("DELETE FROM parcelamentos WHERE id = ?").bind(Number(delParc[1])),
    ]);
    return json({ ok: true });
  }

  if (p === "/api/pago-parcela" && metodo === "POST") {
    const b = await corpo(req);
    if (!MES.test(String(b.mes)) || !Number.isInteger(Number(b.parc_id))) return erro("Pedido inválido.");
    const q = b.pago
      ? "INSERT OR IGNORE INTO pagos_parc (mes, parc_id) VALUES (?, ?)"
      : "DELETE FROM pagos_parc WHERE mes = ? AND parc_id = ?";
    await env.DB.prepare(q).bind(String(b.mes), Number(b.parc_id)).run();
    return json({ ok: true });
  }

  if (p === "/api/avulsos" && metodo === "POST") {
    const b = await corpo(req);
    const descricao = typeof b.descricao === "string" ? b.descricao.trim().slice(0, 80) : "";
    const valor = Number(b.valor);
    if (!descricao || !DATA.test(String(b.data)) || !Number.isFinite(valor) || valor <= 0 || valor > 1e7) {
      return erro("Preencha data, descrição e um valor maior que zero.");
    }
    if (b.mesmo_assim !== true) {
      const igual = await jaLancado(env, "avulsos", String(b.data), descricao, valor);
      if (igual) return json({ duplicado: `Já existe "${igual.descricao}" com esse mesmo valor em ${igual.data.slice(8, 10)}/${igual.data.slice(5, 7)}. É outro lançamento? Toque em OK para lançar mesmo assim.` });
    }
    // Sem categoria escolhida: usa a que você já deu antes para o mesmo nome; senão, adivinha.
    const jaUsada = categoriaValida(b.categoria) ? null : await env.DB.prepare("SELECT categoria FROM avulsos WHERE lower(trim(descricao)) = lower(?) AND categoria IS NOT NULL ORDER BY id DESC LIMIT 1").bind(descricao).first<{ categoria: string }>();
    const cat = categoriaValida(b.categoria) ?? categoriaValida(jaUsada?.categoria) ?? categorizar(descricao, String(b.grupo || ""));
    const cartaoAv = cartaoOuNulo(b.cartao_id);
    await env.DB.prepare("INSERT INTO avulsos (data, grupo, descricao, valor, categoria, cartao_id, forma, conta) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(String(b.data), grupoDa(cat), descricao, valor, cat, cartaoAv, formaOuNula(b.forma, cartaoAv), contaOuNula(b.conta, cartaoAv)).run();
    return json({ ok: true });
  }

  // Revisou o que chegou do banco: some da lista (um item ou todos).
  if (p === "/api/banco-novos/ok" && metodo === "POST") {
    const b = await corpo(req);
    if (b.todos) {
      await env.DB.batch([env.DB.prepare("UPDATE avulsos SET revisar = 0 WHERE revisar = 1"), env.DB.prepare("UPDATE entradas SET revisar = 0 WHERE revisar = 1"), env.DB.prepare("UPDATE parcelamentos SET revisar = 0 WHERE revisar = 1"), env.DB.prepare("DELETE FROM estornos_banco")]);
      return json({ ok: true });
    }
    const t = String(b.tipo), id = b.id;
    if (t === "avulso") await env.DB.prepare("UPDATE avulsos SET revisar = 0 WHERE id = ?").bind(Number(id)).run();
    else if (t === "entrada") await env.DB.prepare("UPDATE entradas SET revisar = 0 WHERE id = ?").bind(Number(id)).run();
    else if (t === "parcelamento") await env.DB.prepare("UPDATE parcelamentos SET revisar = 0 WHERE id = ?").bind(Number(id)).run();
    else if (t === "estorno") await env.DB.prepare("DELETE FROM estornos_banco WHERE externo = ?").bind(String(id)).run();
    else return erro("Pedido inválido.");
    return json({ ok: true });
  }
  // Trocar a categoria de um parcelamento (e lembrar para os próximos com nome parecido).
  const catParc = p.match(/^\/api\/parcelamentos\/(\d+)\/categoria$/);
  if (catParc && metodo === "PUT") {
    const cat = categoriaValida((await corpo(req)).categoria);
    if (!cat) return erro("Categoria inválida.");
    const linha = await env.DB.prepare("SELECT descricao FROM parcelamentos WHERE id = ?").bind(Number(catParc[1])).first<{ descricao: string }>();
    await env.DB.prepare("UPDATE parcelamentos SET categoria = ? WHERE id = ?").bind(cat, Number(catParc[1])).run();
    if (linha) await aprender(env, linha.descricao, cat);
    return json({ ok: true });
  }
  // Trocar a categoria de um gasto (o grupo vem junto).
  const catAvulso = p.match(/^\/api\/avulsos\/(\d+)$/);
  if (catAvulso && metodo === "PUT") {
    const cat = categoriaValida((await corpo(req)).categoria);
    if (!cat) return erro("Categoria inválida.");
    const nomeAv = await env.DB.prepare("SELECT descricao FROM avulsos WHERE id = ?").bind(Number(catAvulso[1])).first<{ descricao: string }>();
    if (nomeAv) await aprender(env, nomeAv.descricao, cat);
    // Troca em todos os gastos com o mesmo nome, de qualquer mês.
    await env.DB.prepare("UPDATE avulsos SET categoria = ?, grupo = ? WHERE id = ? OR lower(trim(descricao)) = (SELECT lower(trim(descricao)) FROM avulsos WHERE id = ?)").bind(cat, grupoDa(cat), Number(catAvulso[1]), Number(catAvulso[1])).run();
    return json({ ok: true });
  }

  // Quanto você pagou num investimento (para calcular o lucro). Vazio apaga.
  const invCusto = p.match(/^\/api\/investimentos\/([\w-]+)$/);
  const numOuNulo = (x: unknown) => (x === "" || x === null || x === undefined ? null : Number(x));
  if (invCusto && metodo === "PUT") {
    const b = await corpo(req);
    const v = numOuNulo(b.custo);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > 1e9)) return erro("Valor inválido.");
    await env.DB.prepare("UPDATE investimentos SET custo = ? WHERE id = ?").bind(v, invCusto[1]).run();
    // Lançado à mão: também dá para mudar nome, onde e o valor de hoje.
    if (invCusto[1].startsWith("manual-") && b.saldo !== undefined) {
      const sd = Number(b.saldo), hoje = hojeSP();
      if (!Number.isFinite(sd) || sd < 0 || sd > 1e9) return erro("Valor de hoje inválido.");
      await env.DB.batch([
        env.DB.prepare("UPDATE investimentos SET nome = COALESCE(?, nome), onde = ?, saldo = ?, data = ? WHERE id = ?").bind(texto(b.nome, 80) || null, texto(b.onde, 60) || null, sd, hoje, invCusto[1]),
        env.DB.prepare("INSERT OR REPLACE INTO invest_hist (inv_id, data, saldo) VALUES (?, ?, ?)").bind(invCusto[1], hoje, sd),
      ]);
    }
    return json({ ok: true });
  }
  if (invCusto && metodo === "DELETE" && invCusto[1].startsWith("manual-")) {
    await env.DB.batch([env.DB.prepare("DELETE FROM investimentos WHERE id = ?").bind(invCusto[1]), env.DB.prepare("DELETE FROM invest_hist WHERE inv_id = ?").bind(invCusto[1])]);
    return json({ ok: true });
  }
  if (p === "/api/investimentos" && metodo === "POST") {
    const b = await corpo(req);
    const nome = texto(b.nome, 80), sd = Number(b.saldo), c = numOuNulo(b.custo), hoje = hojeSP();
    if (!nome) return erro("Dê um nome ao investimento.");
    if (!Number.isFinite(sd) || sd < 0 || sd > 1e9) return erro("Valor de hoje inválido.");
    if (c !== null && (!Number.isFinite(c) || c < 0 || c > 1e9)) return erro("Valor investido inválido.");
    const id = `manual-${crypto.randomUUID()}`;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO investimentos (id, nome, tipo, onde, saldo, data, custo, ativo) VALUES (?, ?, 'MANUAL', ?, ?, ?, ?, 1)").bind(id, nome, texto(b.onde, 60) || null, sd, hoje, c),
      env.DB.prepare("INSERT OR REPLACE INTO invest_hist (inv_id, data, saldo) VALUES (?, ?, ?)").bind(id, hoje, sd),
    ]);
    return json({ ok: true });
  }
  const delAvulso = p.match(/^\/api\/avulsos\/(\d+)$/);
  if (delAvulso && metodo === "DELETE") {
    // Apagou algo que veio do banco: a sincronização não traz de novo.
    await env.DB.batch([env.DB.prepare("INSERT OR IGNORE INTO ignorados_banco (externo) SELECT externo FROM avulsos WHERE id = ? AND externo IS NOT NULL AND externo NOT LIKE 'rend-%'").bind(Number(delAvulso[1])), env.DB.prepare("DELETE FROM avulsos WHERE id = ?").bind(Number(delAvulso[1]))]);
    return json({ ok: true });
  }

  if (p === "/api/entradas" && metodo === "POST") {
    const b = await corpo(req);
    const descricao = typeof b.descricao === "string" ? b.descricao.trim().slice(0, 80) : "";
    const valor = Number(b.valor);
    if (!descricao || !DATA.test(String(b.data)) || !Number.isFinite(valor) || valor <= 0 || valor > 1e7) {
      return erro("Preencha data, descrição e um valor maior que zero.");
    }
    if (b.mesmo_assim !== true) {
      const igual = await jaLancado(env, "entradas", String(b.data), descricao, valor);
      if (igual) return json({ duplicado: `Já existe "${igual.descricao}" com esse mesmo valor em ${igual.data.slice(8, 10)}/${igual.data.slice(5, 7)}. É outro lançamento? Toque em OK para lançar mesmo assim.` });
    }
    await env.DB.prepare("INSERT INTO entradas (data, descricao, valor) VALUES (?, ?, ?)").bind(String(b.data), descricao, valor).run();
    return json({ ok: true });
  }

  const delEntrada = p.match(/^\/api\/entradas\/(\d+)$/);
  if (delEntrada && metodo === "DELETE") {
    await env.DB.batch([env.DB.prepare("INSERT OR IGNORE INTO ignorados_banco (externo) SELECT externo FROM entradas WHERE id = ? AND externo IS NOT NULL AND externo NOT LIKE 'rend-%'").bind(Number(delEntrada[1])), env.DB.prepare("DELETE FROM entradas WHERE id = ?").bind(Number(delEntrada[1]))]);
    return json({ ok: true });
  }

  const plano = await apiPlanejar(req, env, p, metodo);
  if (plano) return plano;
  return erro("Não encontrado.", 404);
}

// Importa um extrato: um script (ou o Claude) le o extrato do banco e manda as linhas aqui.
// {entradas:[{data,descricao,valor}], gastos:[{data,descricao,valor,categoria?}]} (sem categoria: regra pela descricao)
async function importar(req: Request, env: Env): Promise<Response> {
  const token = req.headers.get("x-ingest-token") || "";
  if (!env.INGEST_TOKEN || !(await igual(token, env.INGEST_TOKEN))) return erro("Token inválido.", 401);
  const b = await corpo(req);
  const ent = Array.isArray(b.entradas) ? (b.entradas as Record<string, unknown>[]) : [];
  const gas = Array.isArray(b.gastos) ? (b.gastos as Record<string, unknown>[]) : [];
  if (!ent.length && !gas.length) return erro("Mande entradas ou gastos.");
  if (ent.length + gas.length > 500) return erro("No máximo 500 linhas por vez.");
  const stmts = [];
  for (const [lista, tabela] of [[ent, "entradas"], [gas, "avulsos"]] as const) {
    for (const l of lista) {
      const descricao = typeof l.descricao === "string" ? l.descricao.trim().slice(0, 80) : "";
      const valor = Number(l.valor);
      if (!descricao || !DATA.test(String(l.data)) || !Number.isFinite(valor) || valor <= 0 || valor > 1e7) return erro(`Linha inválida: ${JSON.stringify(l).slice(0, 120)}`);
      if (tabela === "entradas") {
        stmts.push(env.DB.prepare("INSERT INTO entradas (data, descricao, valor) VALUES (?, ?, ?)").bind(String(l.data), descricao, valor));
      } else {
        const cat = categoriaValida(l.categoria) ?? categorizar(descricao, String(l.grupo || ""));
        stmts.push(env.DB.prepare("INSERT INTO avulsos (data, grupo, descricao, valor, categoria) VALUES (?, ?, ?, ?, ?)").bind(String(l.data), grupoDa(cat), descricao, valor, cat));
      }
    }
  }
  await env.DB.batch(stmts);
  return json({ ok: true, gravados: stmts.length });
}

// Conversa com o assistente: {historico:[{role,content}], texto?} ou {historico, audio: base64}.
async function assistente(req: Request, env: Env): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY) return erro("Assistente sem chave configurada.", 500);
  const b = await corpo(req);
  const historico = (Array.isArray(b.historico) ? b.historico : [])
    .filter((t: any) => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string" && t.content.trim())
    .map((t: any) => ({ role: t.role as "user" | "assistant", content: String(t.content).slice(0, 2000) }));
  let texto = typeof b.texto === "string" ? b.texto.trim().slice(0, 2000) : "";
  let ouvido = "";
  if (!texto && typeof b.audio === "string" && b.audio) {
    if (b.audio.length > 6_000_000) return erro("Áudio muito longo. Fale em partes.");
    try { ouvido = texto = await transcrever(env, b.audio); } catch { return erro("Não consegui ouvir o áudio. Tente de novo."); }
    if (!texto) return erro("Não entendi o áudio. Tente de novo, mais perto do microfone.");
  }
  let imagem: Imagem | undefined;
  const im = b.imagem as { tipo?: unknown; dados?: unknown } | undefined;
  if (im && typeof im.dados === "string" && im.dados) {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(String(im.tipo))) return erro("Formato de imagem não aceito. Use JPG ou PNG.");
    if (im.dados.length > 7_000_000) return erro("Imagem muito grande.");
    imagem = { tipo: im.tipo as Imagem["tipo"], dados: im.dados };
  }
  if (!texto && !imagem) return erro("Fale ou escreva alguma coisa.");
  try {
    const r = await conversar(env, (mes) => resumo(env, mes), historico, texto, imagem);
    return json({ ouvido, ...r });
  } catch (e) {
    console.error("assistente", e);
    return erro("O assistente não respondeu agora. Tente de novo em instantes.", 502);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    const pub = PUBLICOS[url.pathname];
    if (pub && req.method === "GET") return new Response(pub[0], { headers: { "content-type": pub[1], "cache-control": "public, max-age=86400" } });

    if (url.pathname === "/api/importar" && req.method === "POST") return importar(req, env);
    // Sincronizar o banco e assistente: sessao ou token de ingestao (para testar por curl).
    if (url.pathname === "/api/sincronizar" && req.method === "POST") {
      const tok = req.headers.get("x-ingest-token") || "";
      const ok = (tok && env.INGEST_TOKEN && (await igual(tok, env.INGEST_TOKEN))) || (await sessaoValida(req, env));
      if (!ok) return erro("Sessão expirada. Entre de novo.", 401);
      const de = url.searchParams.get("previa_de") || undefined, ate = url.searchParams.get("previa_ate") || undefined;
      return json(await sincronizar(env, { ...{ faturas: async (m: string) => ((await resumo(env, m)) as any).cartoes.map((k: any) => ({ id: k.id, nome: k.nome, total: k.total })) }, ...(de && DATA.test(de) ? { previaDe: de, previaAte: ate && DATA.test(ate) ? ate : undefined } : {}) }));
    }
    if (url.pathname === "/api/assistente" && req.method === "POST") {
      const tok = req.headers.get("x-ingest-token") || "";
      const ok = (tok && env.INGEST_TOKEN && (await igual(tok, env.INGEST_TOKEN))) || (await sessaoValida(req, env));
      if (!ok) return erro("Sessão expirada. Entre de novo.", 401);
      return assistente(req, env);
    }

    // Conector do Claude: o segredo no endereço faz o papel da senha.
    if (url.pathname.startsWith("/mcp/")) {
      const seg = url.pathname.slice(5);
      const segredo = await segredoConector(env);
      if (!segredo || segredo.length < 24 || !(await igual(seg, segredo))) return new Response("Não encontrado", { status: 404 });
      return mcp(req, env, (mes) => resumo(env, mes));
    }
    if (url.pathname === "/entrar") {
      if (req.method === "POST") {
        const form = await req.formData();
        const senha = String(form.get("senha") || "");
        if (!env.CAIXA_SENHA || !(await igual(senha, env.CAIXA_SENHA))) return html(ENTRAR(true), 401);
        const exp = String(Date.now() + SESSAO_DIAS * 864e5);
        const valor = encodeURIComponent(`${exp}.${await assinar(env.SESSAO_SEGREDO, exp)}`);
        return new Response(null, {
          status: 303,
          headers: { location: "/", "set-cookie": `${COOKIE}=${valor}; Path=/; Max-Age=${SESSAO_DIAS * 86400}; HttpOnly; Secure; SameSite=Lax` },
        });
      }
      return html(ENTRAR(false));
    }

    if (url.pathname === "/sair") {
      return new Response(null, { status: 303, headers: { location: "/entrar", "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } });
    }

    if (!(await sessaoValida(req, env))) {
      if (url.pathname.startsWith("/api/")) return erro("Sessão expirada. Entre de novo.", 401);
      return Response.redirect(new URL("/entrar", url).toString(), 303);
    }

    if (url.pathname.startsWith("/api/")) return api(req, env, url);
    if (url.pathname === "/" || url.pathname === "/index.html") return html(pagina(env.NOME, (await lerCfg(env, "ia")) || env.IA, await lerCfg(env, "ia_conversa")));
    return erro("Não encontrado.", 404);
  },

  // Cron (wrangler.toml): puxa as transacoes novas do banco.
  async scheduled(evento: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(sincronizar(env, { faturas: async (m: string) => ((await resumo(env, m)) as any).cartoes.map((k: any) => ({ id: k.id, nome: k.nome, total: k.total })) }));
    // Dia 1º, na rodada das 8h de Brasília: manda o resumo do mês que passou (uma vez só).
    const hoje = hojeSP();
    if (evento.cron === "0 11 * * *" && hoje.endsWith("-01")) {
      ctx.waitUntil((async () => {
        const chave = await chaveResend(env);
        if (!chave) return;
        const para = await lerCfg(env, "email_resumo");
        const m = mesAnterior(hoje.slice(0, 7));
        if (!para || (await lerCfg(env, "email_enviado")) === m) return;
        const origem = (await lerCfg(env, "origem")) || "";
        try {
          await enviarResumo({ ...env, RESEND_API_KEY: chave }, para, await resumo(env, m), `${origem}/#fechamento`);
          await gravarCfg(env, "email_enviado", m);
        } catch (e) { console.error("email do resumo", e); }
      })());
    }
  },
};
