// Assistente do Caixa: a pessoa fala (audio vira texto no Workers AI) ou digita,
// o Claude conversa, tira duvida com os numeros do app e lanca/marca coisas via ferramentas.
import Anthropic from "@anthropic-ai/sdk";
import { CATEGORIAS, categoriaValida, categorizar, grupoDa } from "./calc";
import { parecido } from "./pluggy";

export type AssistEnv = {
  DB: D1Database;
  AI: Ai;
  ANTHROPIC_API_KEY: string;
};

// Resumo do mes ja calculado pelo worker (mesma conta da tela).
export type Resumidor = (mes: string) => Promise<any>;

export type Feito = { tipo: "gasto" | "entrada" | "pago" | "apagado"; id?: number; texto: string };

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MODELO = "claude-opus-5-5";

export function hojeSP(): string {
  // Data de Sao Paulo (o Worker roda em UTC).
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

const SISTEMA = `Você é o assistente do Caixa, um app de finanças pessoais. Fale com a pessoa por "você". Fala português do Brasil, como um parceiro de confiança: direto, leve, sem enrolação.

As respostas são lidas em voz alta. Então:
- Responda em 1 a 3 frases curtas. Sem markdown, sem listas, sem emojis.
- Escreva valores como "R$ 80" ou "R$ 1.250,50".

O que você faz:
- Lança gastos e entradas quando a pessoa conta ("gastei 80 no posto", "caiu o salário de 3 mil").
- Marca contas fixas e parcelas como pagas ("paguei o condomínio").
- Responde dúvidas com os números reais do app (quanto sobrou, onde mais gastou, o que vence, se dá pra gastar X).
- Dá opinião honesta quando a pessoa pergunta se vale gastar algo, olhando o que entrou, o que falta pagar e a sobra.

Regras:
- Se o valor ou o que foi comprado não estiver claro, pergunte antes de lançar. Não invente valor, data nem descrição.
- Se estiver claro, lance direto e confirme em uma frase o que fez (valor, descrição e categoria).
- Data: sem data dita, use hoje. "Ontem", "sexta" etc.: calcule a partir de hoje.
- Categoria: escolha a que melhor encaixa; anúncios (Meta, TikTok) são trabalho. Na dúvida, deixe em branco que o app decide pela descrição.
- Descrição curta e clara, como num extrato: "Posto", "iFood", "Mercado".
- Para responder com números, use as ferramentas. Nunca chute número.
- "Desfaz" ou "apaga o último": use apagar_lancamento com o id que você acabou de lançar.
- Pix pendente não conta como entrada.

Prints e fotos (comprovante de Pix, nota fiscal, cupom, tela do banco ou da fatura):
- Leia valor, data, onde foi (estabelecimento ou pessoa) e como foi pago: cartão de crédito (qual), Pix, débito ou boleto, e de qual banco/conta saiu.
- Antes de lançar, diga em uma frase o que entendeu e pergunte se pode lançar. Ex.: "Vi R$ 52,90 no Posto Shell, dia 12, no débito do PicPay, categoria Transporte. Posso lançar?". Só lance depois que a pessoa confirmar.
- Se algo não aparecer no print (data, valor), pergunte. Se o print mostrar mais de um gasto, liste e pergunte quais lançar.
- Se for comprovante de algo recebido (Pix recebido), é entrada, não gasto.
- Pagamento de fatura de cartão não é gasto novo: avise e não lance.
- Compra no crédito: use o nome do cartão exatamente como está na lista de cartões. Pix, débito ou boleto: use forma e conta.`;

export const FERRAMENTAS: Anthropic.Beta.BetaTool[] = [
  {
    name: "resumo_mes",
    description: "Números do mês: quanto entrou, saiu, sobra, falta pagar; gastos por categoria; contas fixas e parcelas (pagas ou não, dia de vencimento); dívidas em aberto. Use para qualquer pergunta sobre a situação do mês.",
    input_schema: {
      type: "object",
      properties: { mes: { type: "string", description: "AAAA-MM. Mês atual se não for dito." } },
      required: ["mes"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "listar_gastos",
    description: "Lista os gastos avulsos de um mês (id, data, descrição, valor, categoria), do mais novo pro mais antigo. Filtre por categoria ou por um trecho da descrição.",
    input_schema: {
      type: "object",
      properties: {
        mes: { type: "string", description: "AAAA-MM" },
        categoria: { anyOf: [{ type: "string", enum: CATEGORIAS.map((c) => c.id) }, { type: "null" }], description: "Filtro opcional" },
        busca: { type: ["string", "null"], description: "Trecho da descrição, opcional (ex.: ifood)" },
      },
      required: ["mes", "categoria", "busca"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "lancar_gasto",
    description: "Lança um gasto avulso que já aconteceu.",
    input_schema: {
      type: "object",
      properties: {
        descricao: { type: "string", description: "Curta, estilo extrato" },
        valor: { type: "number", description: "Em reais, maior que zero" },
        data: { type: "string", description: "AAAA-MM-DD" },
        categoria: { anyOf: [{ type: "string", enum: CATEGORIAS.map((c) => c.id) }, { type: "null" }], description: "null = o app escolhe pela descrição" },
        cartao: { type: ["string", "null"], description: "Nome do cartão de crédito usado, igual à lista de cartões. null se não foi no crédito ou não se sabe." },
        forma: { anyOf: [{ type: "string", enum: ["pix", "debito", "boleto"] }, { type: "null" }], description: "Quando não foi no cartão de crédito. null se não se sabe." },
        conta: { type: ["string", "null"], description: "Banco/conta de onde saiu o dinheiro no Pix, débito ou boleto (ex.: PicPay). null se não se sabe." },
        mesmo_assim: { type: ["boolean", "null"], description: "true só se a pessoa confirmou que é outro lançamento igual, e não o mesmo repetido. Normalmente null." },
      },
      required: ["descricao", "valor", "data", "categoria", "cartao", "forma", "conta", "mesmo_assim"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "lancar_entrada",
    description: "Lança dinheiro que entrou (venda, Pix recebido, salário).",
    input_schema: {
      type: "object",
      properties: {
        descricao: { type: "string" },
        valor: { type: "number", description: "Em reais, maior que zero" },
        data: { type: "string", description: "AAAA-MM-DD" },
        mesmo_assim: { type: ["boolean", "null"], description: "true só se a pessoa confirmou que é outro lançamento igual, e não o mesmo repetido. Normalmente null." },
      },
      required: ["descricao", "valor", "data", "mesmo_assim"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "marcar_conta",
    description: "Marca (ou desmarca) uma conta fixa ou parcela de dívida como paga num mês. Busca pelo nome.",
    input_schema: {
      type: "object",
      properties: {
        nome: { type: "string", description: "Nome ou parte do nome da conta (ex.: condomínio, aluguel, empréstimo)" },
        mes: { type: "string", description: "AAAA-MM" },
        pago: { type: "boolean" },
      },
      required: ["nome", "mes", "pago"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "apagar_lancamento",
    description: "Apaga um gasto ou entrada pelo id (para desfazer um lançamento errado).",
    input_schema: {
      type: "object",
      properties: { tipo: { type: "string", enum: ["gasto", "entrada"] }, id: { type: "integer" } },
      required: ["tipo", "id"],
      additionalProperties: false,
    },
    strict: true,
  },
];

const brl = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
// Já existe um lançamento igual? Mesmo valor no mesmo dia, ou no dia vizinho com nome parecido (à mão ou vindo do banco).
export async function jaLancado(env: { DB: D1Database }, tabela: "avulsos" | "entradas", data: string, descricao: string, valor: number): Promise<{ id: number; data: string; descricao: string } | null> {
  const xs = (await env.DB.prepare(`SELECT id, data, descricao FROM ${tabela} WHERE abs(valor - ?) < 0.005 AND data BETWEEN date(?, '-1 day') AND date(?, '+1 day') ORDER BY id DESC`).bind(valor, data, data).all<{ id: number; data: string; descricao: string }>()).results;
  return xs.find((x) => x.data === data || parecido(x.descricao, descricao) > 0) ?? null;
}
const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export async function executar(nome: string, input: any, env: AssistEnv, resumir: Resumidor, feitos: Feito[]): Promise<string> {
  if (nome === "resumo_mes") {
    if (!MES.test(input.mes)) return "Mês inválido.";
    const d = await resumir(input.mes);
    const porCat: Record<string, number> = {};
    for (const a of d.avulsos) porCat[a.categoria] = (porCat[a.categoria] || 0) + a.valor;
    return JSON.stringify({
      mes: d.mes,
      caixa: d.caixa,
      gastos_por_categoria: Object.entries(porCat).map(([k, v]) => ({ categoria: CATEGORIAS.find((c) => c.id === k)?.nome ?? k, total: Math.round(v * 100) / 100 })).sort((a, b) => b.total - a.total),
      contas_fixas: d.custos.map((c: any) => ({ nome: c.item, valor: c.valor, dia: c.dia, paga: c.pago, trabalho: c.grupo === "operacao" })),
      parcelas_do_mes: d.parcelas.map((p: any) => ({ nome: p.descricao, valor: p.valor, dia: p.dia, paga: p.pago, parcela: `${p.n}/${p.parcelas}` })),
      dividas_em_aberto: d.dividas.filter((x: any) => x.falta > 0).map((x: any) => ({ nome: x.descricao, falta: x.falta, plano: x.inicio ? `${x.parcelas}x desde ${x.inicio}` : "sem plano" })),
      entradas: d.entradas.length,
    });
  }

  if (nome === "listar_gastos") {
    if (!MES.test(input.mes)) return "Mês inválido.";
    const d = await resumir(input.mes);
    const b = input.busca ? sem(input.busca) : "";
    const lista = d.avulsos.filter((a: any) => (!input.categoria || a.categoria === input.categoria) && (!b || sem(a.descricao).includes(b)));
    const total = lista.reduce((s: number, a: any) => s + a.valor, 0);
    return JSON.stringify({ quantidade: lista.length, total: Math.round(total * 100) / 100, gastos: lista.slice(0, 40).map((a: any) => ({ id: a.id, data: a.data, descricao: a.descricao, valor: a.valor, categoria: a.categoria })) });
  }

  if (nome === "lancar_gasto" || nome === "lancar_entrada") {
    const descricao = String(input.descricao || "").trim().slice(0, 80);
    const valor = Number(input.valor);
    if (!descricao || !DATA.test(String(input.data)) || !Number.isFinite(valor) || valor <= 0 || valor > 1e7) return "Dados inválidos: preciso de descrição, valor maior que zero e data AAAA-MM-DD.";
    const igual = input.mesmo_assim === true ? null : await jaLancado(env, nome === "lancar_entrada" ? "entradas" : "avulsos", input.data, descricao, valor);
    if (igual) return `NÃO lancei: já existe "${igual.descricao}" de ${brl(valor)} em ${igual.data} (id ${igual.id}). Avise a pessoa e pergunte se é outro lançamento. Só repita com mesmo_assim = true se ela confirmar.`;
    if (nome === "lancar_entrada") {
      const r = await env.DB.prepare("INSERT INTO entradas (data, descricao, valor) VALUES (?, ?, ?)").bind(input.data, descricao, valor).run();
      const id = Number(r.meta.last_row_id);
      feitos.push({ tipo: "entrada", id, texto: `Entrada ${descricao} ${brl(valor)}` });
      return `Entrada lançada (id ${id}).`;
    }
    const cat = categoriaValida(input.categoria) ?? categorizar(descricao);
    let cartaoId: number | null = null, cartaoNome = "";
    if (input.cartao) {
      const cs = (await env.DB.prepare("SELECT id, nome FROM cartoes").all<{ id: number; nome: string }>()).results;
      const k = cs.find((c) => sem(c.nome) === sem(String(input.cartao))) || cs.find((c) => sem(c.nome).includes(sem(String(input.cartao))) || sem(String(input.cartao)).includes(sem(c.nome)));
      if (!k) return `Não achei o cartão "${input.cartao}". Cartões: ${cs.map((c) => c.nome).join(", ")}. Pergunte qual foi.`;
      cartaoId = k.id; cartaoNome = k.nome;
    }
    const forma = !cartaoId && ["pix", "debito", "boleto"].includes(input.forma) ? input.forma : null;
    const conta = !cartaoId && input.conta ? String(input.conta).trim().slice(0, 40) : null;
    const r = await env.DB.prepare("INSERT INTO avulsos (data, grupo, descricao, valor, categoria, cartao_id, forma, conta) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(input.data, grupoDa(cat), descricao, valor, cat, cartaoId, forma, conta).run();
    const id = Number(r.meta.last_row_id);
    const nomeCat = CATEGORIAS.find((c) => c.id === cat)!.nome;
    const pag = cartaoId ? ` · cartão ${cartaoNome}` : forma ? ` · ${({ pix: "Pix", debito: "Débito", boleto: "Boleto" } as Record<string, string>)[forma]}${conta ? " " + conta : ""}` : "";
    feitos.push({ tipo: "gasto", id, texto: `Gasto ${descricao} ${brl(valor)} · ${nomeCat}${pag}` });
    return `Gasto lançado (id ${id}) em ${nomeCat}.`;
  }

  if (nome === "marcar_conta") {
    if (!MES.test(input.mes)) return "Mês inválido.";
    const d = await resumir(input.mes);
    const alvo = sem(String(input.nome));
    const fixas = d.custos.filter((c: any) => sem(c.item).includes(alvo));
    const parcs = d.parcelas.filter((p: any) => sem(p.descricao).includes(alvo));
    const achados = [...fixas.map((c: any) => ({ t: "fixo", id: c.id, nome: c.item })), ...parcs.map((p: any) => ({ t: "parc", id: p.id, nome: p.descricao }))];
    if (!achados.length) return `Nenhuma conta com "${input.nome}" em ${input.mes}. Contas do mês: ${[...d.custos.map((c: any) => c.item), ...d.parcelas.map((p: any) => p.descricao)].join(", ")}.`;
    if (achados.length > 1) return `Mais de uma conta bate: ${achados.map((a) => a.nome).join(", ")}. Pergunte qual.`;
    const a = achados[0];
    const q = a.t === "fixo"
      ? (input.pago ? "INSERT OR IGNORE INTO pagos (mes, custo_id) VALUES (?, ?)" : "DELETE FROM pagos WHERE mes = ? AND custo_id = ?")
      : (input.pago ? "INSERT OR IGNORE INTO pagos_parc (mes, parc_id) VALUES (?, ?)" : "DELETE FROM pagos_parc WHERE mes = ? AND parc_id = ?");
    await env.DB.prepare(q).bind(input.mes, a.id).run();
    feitos.push({ tipo: "pago", texto: `${a.nome} ${input.pago ? "marcada como paga" : "voltou pra a pagar"}` });
    return `${a.nome}: ${input.pago ? "paga" : "a pagar"} em ${input.mes}.`;
  }

  if (nome === "apagar_lancamento") {
    const tabela = input.tipo === "entrada" ? "entradas" : "avulsos";
    await env.DB.prepare(`INSERT OR IGNORE INTO ignorados_banco (externo) SELECT externo FROM ${tabela} WHERE id = ? AND externo IS NOT NULL`).bind(Number(input.id)).run().catch(() => null);
    const r = await env.DB.prepare(`DELETE FROM ${tabela} WHERE id = ?`).bind(Number(input.id)).run();
    if (!r.meta.changes) return "Não achei esse lançamento.";
    feitos.push({ tipo: "apagado", texto: `${input.tipo === "entrada" ? "Entrada" : "Gasto"} apagado` });
    return "Apagado.";
  }

  return "Ferramenta desconhecida.";
}

// Audio (base64) -> texto, Whisper no Workers AI.
export async function transcrever(env: AssistEnv, audioB64: string): Promise<string> {
  const r = (await env.AI.run("@cf/openai/whisper-large-v3-turbo" as any, { audio: audioB64, language: "pt", vad_filter: true } as any)) as { text?: string };
  return (r.text || "").trim();
}

type Turno = { role: "user" | "assistant"; content: string };

export type Imagem = { tipo: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; dados: string };

export async function conversar(env: AssistEnv, resumir: Resumidor, historico: Turno[], texto: string, imagem?: Imagem): Promise<{ resposta: string; feitos: Feito[] }> {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const hoje = hojeSP();
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...historico.slice(-20).map((t) => ({ role: t.role, content: t.content })),
    { role: "user", content: imagem
      ? [{ type: "image", source: { type: "base64", media_type: imagem.tipo, data: imagem.dados } }, { type: "text", text: texto || "Leia este print e me diga o que lançar." }]
      : texto },
  ];
  const cartoes = (await env.DB.prepare("SELECT nome FROM cartoes ORDER BY nome").all<{ nome: string }>()).results.map((c) => c.nome);
  const feitos: Feito[] = [];
  const system = `${SISTEMA}\n\nHoje é ${hoje} (mês ${hoje.slice(0, 7)}). Categorias: ${CATEGORIAS.map((c) => `${c.id} = ${c.nome}`).join("; ")}. Cartões de crédito: ${cartoes.join(", ") || "nenhum"}.`;

  for (let volta = 0; volta < 8; volta++) {
    const r = await client.beta.messages.create({
      model: MODELO,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system,
      tools: FERRAMENTAS,
      messages,
    } as any);
    if (r.stop_reason === "refusal") return { resposta: "Não consegui responder isso. Tenta falar de outro jeito?", feitos };
    if (r.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: r.content as any }); continue; }
    const usos = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (r.stop_reason !== "tool_use" || !usos.length) {
      const resposta = r.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join(" ").trim();
      return { resposta: resposta || "Feito.", feitos };
    }
    messages.push({ role: "assistant", content: r.content as any });
    const resultados: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const u of usos) {
      try {
        resultados.push({ type: "tool_result", tool_use_id: u.id, content: await executar(u.name, u.input, env, resumir, feitos) });
      } catch (e) {
        resultados.push({ type: "tool_result", tool_use_id: u.id, content: `Erro: ${(e as Error).message}`, is_error: true });
      }
    }
    messages.push({ role: "user", content: resultados });
  }
  return { resposta: "Me perdi aqui. Pode repetir?", feitos };
}
