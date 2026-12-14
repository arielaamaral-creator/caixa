// Conector MCP do Caixa: o app do Claude (na assinatura da pessoa) usa as mesmas
// ferramentas do assistente. Endereço: /mcp/<MCP_SEGREDO>. Só JSON-RPC por POST, sem streaming.
import { FERRAMENTAS, executar, hojeSP, type AssistEnv, type Feito, type Resumidor } from "./assistente";
import { CATEGORIAS } from "./calc";

const INSTRUCOES = `Caixa é o app de finanças pessoais da pessoa. Use estas ferramentas para lançar gastos e entradas, marcar contas pagas e responder com os números reais do app.
- Prints e fotos (comprovante de Pix, nota, cupom, tela do banco): leia valor, data, onde foi e como foi pago (cartão de crédito e qual, Pix, débito ou boleto, e de qual conta saiu). Antes de lançar, diga em uma frase o que entendeu e pergunte se pode lançar. Só lance depois da confirmação.
- Chame info_caixa antes do primeiro lançamento da conversa, para saber a data de hoje, os nomes dos cartões e as categorias.
- Não invente valor, data nem descrição. Descrição curta, estilo extrato.
- Pagamento de fatura de cartão não é gasto novo. Pix recebido é entrada.
- Para desfazer, use apagar_lancamento com o id que você acabou de lançar.`;

const INFO = {
  name: "info_caixa",
  description: "Data de hoje (fuso de São Paulo), nomes dos cartões de crédito cadastrados, bancos já usados e as categorias de gasto. Chame antes de lançar.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

const ferramentas = () => [INFO, ...FERRAMENTAS.map((t: any) => ({ name: t.name, description: t.description, inputSchema: t.input_schema }))];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

const resp = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const falha = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function tratar(m: Rpc, env: AssistEnv, resumir: Resumidor): Promise<object | null> {
  const id = m.id;
  const notificacao = id === undefined || id === null;
  switch (m.method) {
    case "initialize":
      return resp(id, {
        protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "caixa", title: "Caixa", version: "1.0.0" },
        instructions: INSTRUCOES,
      });
    case "ping":
      return resp(id, {});
    case "tools/list":
      return resp(id, { tools: ferramentas() });
    case "tools/call": {
      const nome = String(m.params?.name || "");
      const args = m.params?.arguments || {};
      try {
        let texto: string;
        if (nome === "info_caixa") {
          const cartoes = (await env.DB.prepare("SELECT nome FROM cartoes ORDER BY nome").all<{ nome: string }>()).results.map((c) => c.nome);
          const contas = (await env.DB.prepare("SELECT DISTINCT conta FROM (SELECT conta FROM avulsos UNION SELECT conta FROM custos UNION SELECT banco AS conta FROM reservas) WHERE conta IS NOT NULL").all<{ conta: string }>()).results.map((c) => c.conta);
          texto = JSON.stringify({ hoje: hojeSP(), cartoes_de_credito: cartoes, bancos_ja_usados: contas, categorias: CATEGORIAS.map((c) => ({ id: c.id, nome: c.nome })) });
        } else if (ferramentas().some((t) => t.name === nome)) {
          // Mesmos defaults do assistente: campos opcionais ausentes viram null.
          const t: any = FERRAMENTAS.find((x) => x.name === nome);
          const input = { ...Object.fromEntries((t.input_schema.required || []).map((k: string) => [k, null])), ...args };
          const feitos: Feito[] = [];
          texto = await executar(nome, input, env, resumir, feitos);
          if (feitos.length) texto += `\nFeito: ${feitos.map((f) => f.texto + (f.id ? ` (id ${f.id})` : "")).join("; ")}`;
        } else {
          return falha(id, -32602, `Ferramenta desconhecida: ${nome}`);
        }
        return resp(id, { content: [{ type: "text", text: texto }], isError: false });
      } catch (e) {
        return resp(id, { content: [{ type: "text", text: `Erro: ${(e as Error).message}` }], isError: true });
      }
    }
    default:
      if (notificacao) return null; // notifications/initialized etc.
      return falha(id, -32601, `Método não suportado: ${m.method}`);
  }
}

export async function mcp(req: Request, env: AssistEnv, resumir: Resumidor): Promise<Response> {
  if (req.method !== "POST") return new Response("Use POST.", { status: 405, headers: { allow: "POST" } });
  let corpo: unknown;
  try { corpo = await req.json(); } catch { return Response.json(falha(null, -32700, "JSON inválido"), { status: 400 }); }
  const lote = Array.isArray(corpo) ? corpo : [corpo];
  const saidas = (await Promise.all(lote.map((m) => tratar(m as Rpc, env, resumir)))).filter((x): x is object => !!x);
  if (!saidas.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(corpo) ? saidas : saidas[0]);
}
