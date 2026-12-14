import app from "./app.html";
import entrar from "./entrar.html";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Botão de IA no topo: abre a IA escolhida no wrangler.toml ([vars] IA), que lança no Caixa pelo conector.
// Os ícones são desenhos simples nas cores de cada uma, não os logotipos oficiais.
const PEDIDO = encodeURIComponent("Lança no Caixa: ");
const IAS: Record<string, { nome: string; link: string; cor: string; svg: string }> = {
  claude: {
    nome: "Claude", link: `https://claude.ai/new?q=${PEDIDO}`, cor: "#d97757",
    svg: `<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true">${Array.from({ length: 12 }, (_, i) => `<rect x="11" y="2.2" width="2" height="9.3" rx="1" transform="rotate(${i * 30} 12 12)"/>`).join("")}</svg>`,
  },
  chatgpt: {
    nome: "ChatGPT", link: `https://chatgpt.com/?q=${PEDIDO}`, cor: "#10a37f",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" aria-hidden="true">${Array.from({ length: 6 }, (_, i) => `<ellipse cx="12" cy="8" rx="3.2" ry="5" transform="rotate(${i * 60} 12 12)"/>`).join("")}</svg>`,
  },
  gemini: {
    nome: "Gemini", link: "https://gemini.google.com/app", cor: "linear-gradient(135deg,#4285f4,#9b72cb 60%,#d96570)",
    svg: `<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2c.6 5.3 4.7 9.4 10 10-5.3.6-9.4 4.7-10 10-.6-5.3-4.7-9.4-10-10 5.3-.6 9.4-4.7 10-10z"/></svg>`,
  },
};

function botaoIA(ia: string, conversa?: string | null): string {
  const qual = ia.trim().toLowerCase();
  // "interno": o assistente de dentro do app (precisa de ANTHROPIC_API_KEY).
  if (qual === "interno") return `<button class="btn ghost btn-ai" id="btn-ai" aria-label="Assistente"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/></svg></button>`;
  const x = IAS[qual];
  if (!x) return ""; // IA = "nenhuma" (ou vazio): sem botão
  const link = conversa ? esc(conversa) : x.link;
  return `<a class="btn ghost btn-ai" id="btn-ai" href="${link}" target="_blank" rel="noopener" aria-label="Abrir no ${x.nome}" title="Abrir no ${x.nome} (lança no Caixa pelo conector)" style="background:${x.cor}">${x.svg}</a>`;
}

// Nome e IA vêm do wrangler.toml ([vars] NOME e IA).
export const pagina = (nome = "Você", ia = "claude", conversa: string | null = null): string => {
  const n = nome.trim().slice(0, 40) || "Você";
  return app.replaceAll("{{NOME}}", esc(n)).replaceAll("{{INICIAL}}", esc(n.charAt(0).toUpperCase())).replace("{{BOTAO_IA}}", botaoIA(ia, conversa));
};
export const ENTRAR = (erro: boolean): string =>
  entrar.replace("<!--ERRO-->", erro ? '<p class="erro">Senha errada. Tente de novo.</p>' : "");
