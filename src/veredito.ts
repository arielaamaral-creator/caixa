// Resumo do mês em linguagem informal: elogia mês bom, puxa a orelha onde estourou.
// Usado na tela (Visão geral e Fechamento) e no email do dia 1º.
import { CATEGORIAS } from "./calc";

export type Veredito = { titulo: string; tom: "otimo" | "ruim" | ""; itens: [string, string][] };

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const brl = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const V = (v: number) => `<b class="nw">${brl(v)}</b>`;
const catDe = (id: string) => CATEGORIAS.find((k) => k.id === id) || CATEGORIAS[CATEGORIAS.length - 1];
// Escolhe sempre a mesma frase para o mesmo mês (não muda a cada vez que abre).
const sorteio = (chave: string, lista: string[]) => { let h = 0; for (const ch of chave) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return lista[h % lista.length]; };

export function veredito(d: any, andamento = false): Veredito {
  const m: string = d.mes;
  const c = d.caixa, r = d.reserva;
  const nomeMes = MESES[Number(m.slice(5, 7)) - 1];
  const pe = (d.avulsos as any[]).filter((x) => catDe(x.categoria).grupo !== "operacao");
  const orc = (d.orcamento || []) as { categoria: string; orcado: number; realizado: number }[];
  const estouros = orc.filter((x) => x.orcado > 0 && x.realizado > x.orcado + 0.5).map((x) => ({ k: catDe(x.categoria), v: x.realizado - x.orcado })).sort((a, b) => b.v - a.v);
  const folgas = orc.filter((x) => x.orcado >= 50 && x.realizado < x.orcado * 0.8).map((x) => ({ k: catDe(x.categoria), real: x.realizado, orc: x.orcado })).sort((a, b) => (b.orc - b.real) - (a.orc - a.real));
  const guardouTudo = r.previsto > 0 && r.guardadoMes >= r.previsto - 0.01;
  const pontos = (c.sobra >= 0 ? 1 : 0) + (estouros.length === 0 ? 1 : 0) + (guardouTudo ? 1 : 0);
  const itens: [string, string][] = [];

  itens.push(c.sobra >= 0
    ? ["💵", `${andamento ? "Até agora sobram" : "Sobrou"} ${V(c.sobra)}. ${sorteio(m + "s", ["Dinheiro no bolso é outra vibe.", "No azul, que delícia.", andamento ? "Segue assim!" : "O mês terminou e o dinheiro não."])}`]
    : ["🚨", `${andamento ? "Até agora faltam" : "Faltaram"} ${V(-c.sobra)}. ${sorteio(m + "f", ["Saiu mais do que entrou, aí complica.", "O mês está maior que o salário.", "O vermelho apareceu, bora virar esse jogo."])}`]);
  estouros.slice(0, 3).forEach((x) => itens.push(["🙈", sorteio(m + x.k.id, [
    `Em <b>${esc(x.k.nome)}</b> você meteu o pé na jaca: ${V(x.v)} acima do combinado.`,
    `<b>${esc(x.k.nome)}</b> saiu do controle: passou ${V(x.v)} do limite.`,
    `<b>${esc(x.k.nome)}</b>, hein? ${V(x.v)} a mais do que o planejado. Segura essa mão!`,
    `Que fase em <b>${esc(x.k.nome)}</b>: ${V(x.v)} além do orçamento.`,
  ])]));
  if (!estouros.length && orc.some((x) => x.orcado > 0)) itens.push(["🏆", "Nenhuma categoria estourou o orçamento. Disciplina de respeito!"]);
  if (folgas[0]) itens.push(["👏", `Em <b>${esc(folgas[0].k.nome)}</b> você mandou bem: gastou só ${V(folgas[0].real)} de ${brl(folgas[0].orc)}.`]);

  const grupos: Record<string, { nome: string; n: number; v: number }> = {};
  pe.filter((x) => x.categoria !== "dividas" && x.categoria !== "cartao").forEach((x) => {
    const k = String(x.descricao).toLowerCase().trim();
    (grupos[k] ||= { nome: x.descricao, n: 0, v: 0 });
    grupos[k].n++; grupos[k].v += x.valor;
  });
  const repetido = Object.values(grupos).filter((x) => x.n >= 3).sort((a, b) => b.v - a.v)[0];
  if (repetido) itens.push(["👀", `Foi <b>${repetido.n} vezes</b> no ${esc(repetido.nome)} (${V(repetido.v)}). Será que todas eram necessárias?`]);
  const peq = pe.filter((x) => x.valor <= 60 && x.categoria !== "dividas");
  const somaPeq = peq.reduce((t, x) => t + x.valor, 0);
  if (somaPeq >= 150) itens.push(["🐜", `Os gastinhos de até R$ 60 somaram ${V(somaPeq)} em ${peq.length} vezes. Formiguinha também pesa.`]);
  if (r.previsto > 0) itens.push(guardouTudo
    ? ["💰", `Guardou ${V(r.guardadoMes)}, como planejado. Arrasou!`]
    : r.guardadoMes > 0
      ? ["🐷", `Guardou ${V(r.guardadoMes)} de ${brl(r.previsto)} previstos. Faltou um tiquinho.`]
      : ["🐷", andamento ? `Ainda não guardou nada em ${nomeMes}. Dá tempo!` : `Não guardou nada em ${nomeMes}. Mês que vem a gente compensa.`]);

  const titulo = pontos === 3 ? sorteio(m + "t", ["Mês ótimo! Pode se orgulhar 🎉", "Que mês, hein! Parabéns 🎉", "Mandou muito bem esse mês 🎉"])
    : pontos === 2 ? sorteio(m + "t", ["Mês bom, dá pra melhorar um tiquinho", "Quase lá! Faltou pouco pra ser perfeito"])
    : sorteio(m + "t", ["Mês desandou, bora ajeitar", "Esse mês foi caótico, hein?", "Mês puxado. Respira e bora pro próximo"]);
  return { titulo, tom: pontos === 3 ? "otimo" : pontos <= 1 ? "ruim" : "", itens };
}

export const nomeDoMes = (m: string) => MESES[Number(m.slice(5, 7)) - 1];
