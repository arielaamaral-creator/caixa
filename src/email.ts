// Email do resumo do mês, pelo Resend (https://resend.com, grátis até 3.000 emails/mês).
// Sem domínio próprio, o Resend só entrega no email dono da conta — que é o caso de uso pessoal.
import { veredito, nomeDoMes } from "./veredito";
import { CATEGORIAS } from "./calc";

const brl = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

export type EmailEnv = { RESEND_API_KEY?: string; RESEND_DE?: string };

export async function enviarResumo(env: EmailEnv, para: string, d: any, link: string): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error("Falta a chave do Resend (RESEND_API_KEY).");
  const v = veredito(d);
  const nome = nomeDoMes(d.mes);
  const c = d.caixa || {}, rs = d.reserva || {};
  // Números do mês e as categorias onde o dinheiro mais foi.
  const caixas = [["Entrou", c.entrou || 0, "#10b981"], ["Saiu", (c.saiu || 0) - (c.daReserva || 0), "#1c1917"], [(c.sobra || 0) >= 0 ? "Sobrou" : "Faltou", Math.abs(c.sobra || 0), (c.sobra || 0) >= 0 ? "#10b981" : "#f43f5e"], ["Guardou", rs.guardadoMes || 0, "#8b5cf6"]] as [string, number, string][];
  const numeros = `<table role="presentation" width="100%" style="border-collapse:collapse;margin:4px 0 16px"><tr>${caixas.map(([t, val, cr]) => `<td style="width:25%;padding:8px 4px;background:#f4f3f1;border-radius:12px;text-align:center"><div style="font-size:11px;color:#78716c;text-transform:uppercase;letter-spacing:.04em">${t}</div><div style="font-size:14px;font-weight:700;color:${cr};white-space:nowrap">${brl(val)}</div></td>`).join('<td style="width:6px"></td>')}</tr></table>`;
  const cats = ((d.orcamento || []) as { categoria: string; orcado: number; realizado: number }[]).filter((x) => x.realizado > 0).sort((a, b) => b.realizado - a.realizado).slice(0, 6);
  const nomeCat = (id: string) => (CATEGORIAS.find((k) => k.id === id) || { nome: id }).nome;
  const onde = cats.length ? `<div style="font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#78716c;margin:18px 0 6px">Onde o dinheiro foi</div><table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px">${cats.map((x) => { const passou = x.orcado > 0 && x.realizado > x.orcado + 0.5; return `<tr><td style="padding:6px 0;border-bottom:1px solid #eee">${nomeCat(x.categoria)}${x.orcado > 0 ? `<span style="color:#a8a29e"> · de ${brl(x.orcado)}</span>` : ""}</td><td style="padding:6px 0;border-bottom:1px solid #eee;text-align:right;font-weight:600;color:${passou ? "#f43f5e" : "#1c1917"};white-space:nowrap">${brl(x.realizado)}</td></tr>`; }).join("")}</table>` : "";
  const cor = v.tom === "otimo" ? "#10b981" : v.tom === "ruim" ? "#f43f5e" : "#8b5cf6";
  const html = `<!doctype html><html><body style="margin:0;background:#f4f3f1;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1c1917">
<div style="max-width:520px;margin:0 auto;padding:24px 16px">
  <div style="background:#fff;border-radius:20px;padding:22px 22px 18px;border:2px solid ${cor}">
    <div style="font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#78716c">Resumo de ${nome}</div>
    <h1 style="font-size:21px;margin:6px 0 14px">${v.titulo}</h1>
    ${numeros}
    ${v.itens.map(([ic, t]) => `<p style="margin:0 0 10px;font-size:15px;line-height:1.5"><span style="display:inline-block;width:26px">${ic}</span>${t}</p>`).join("")}
    ${onde}
    <a href="${link}" style="display:inline-block;margin-top:18px;background:#1c1917;color:#fff;text-decoration:none;padding:11px 18px;border-radius:999px;font-weight:600;font-size:14px">Ver o fechamento no Caixa</a>
  </div>
  <p style="font-size:12px;color:#a8a29e;text-align:center;margin-top:14px">Enviado pelo seu app Caixa no dia 1º de cada mês. Para parar, apague o email em Ajustes.</p>
</div></body></html>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.RESEND_DE || "Caixa <onboarding@resend.dev>", to: [para], subject: `Caixa · ${v.titulo.replace(/ 🎉$/, "")} (${nome})`, html }),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error(`O Resend recusou o envio (${r.status}). ${t.slice(0, 200)}`);
  }
}
