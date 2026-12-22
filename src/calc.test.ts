import { describe, expect, it } from "vitest";
import { calcular, categorizar, mesesEntre, parcelaDoMes, restante, somarMeses } from "./calc";

describe("calcular", () => {
  it("fecha a conta do mes", () => {
    const c = calcular(
      [
        { id: 1, grupo: "pessoal", item: "Condomínio", valor: 900, dia: 14, exemplo: 0, pago: true },
        { id: 2, grupo: "operacao", item: "Assinatura de IA", valor: 1200, dia: 13, exemplo: 0 },
      ],
      [{ id: 1, data: "2026-11-03", grupo: "pessoal", descricao: "Farmácia", valor: 100 }],
      [{ id: 1, data: "2026-11-05", descricao: "Salário", valor: 5000 }],
      [{ id: 1, descricao: "Empréstimo", valor: 300, n: 1, parcelas: 10, dia: 5, pago: false }],
    );
    expect(c.entrou).toBe(5000);
    expect(c.fixas).toBe(2100);
    expect(c.dividas).toBe(300);
    expect(c.avulsos).toBe(100);
    expect(c.saiu).toBe(2500);
    expect(c.sobra).toBe(2500);
    expect(c.pago).toBe(1000);
    expect(c.aPagar).toBe(1500);
  });

  it("conta paga com a reserva não derruba a sobra do mês", () => {
    const c = calcular(
      [{ id: 1, grupo: "pessoal", item: "Assinatura anual", valor: 900, dia: null, exemplo: 0, anual: 1, inicio: "2027-01", res_parcelas: 12, res_inicio: "2027-03" }],
      [{ id: 1, data: "2027-01-03", grupo: "pessoal", descricao: "Farmácia", valor: 100 }],
      [{ id: 1, data: "2027-01-05", descricao: "Salário", valor: 500 }],
      [],
    );
    expect(c.saiu).toBe(1000);
    expect(c.daReserva).toBe(900);
    expect(c.sobra).toBe(400);
    expect(c.aPagar).toBe(900);
  });

  it("parcela do mes, primeira diferente e o que falta", () => {
    const p = { id: 1, descricao: "Acordo do cartão", valor_parcela: 100, valor_primeira: 600, parcelas: 60, inicio: "2026-12", dia: 20, nota: null };
    expect(parcelaDoMes(p, "2026-11")).toBeNull();
    expect(parcelaDoMes(p, "2026-12")).toMatchObject({ n: 1, valor: 600 });
    expect(parcelaDoMes(p, "2027-01")).toMatchObject({ n: 2, valor: 100 });
    expect(parcelaDoMes(p, "2031-11")).toMatchObject({ n: 60, valor: 100 });
    expect(parcelaDoMes(p, "2031-12")).toBeNull();
    expect(parcelaDoMes({ ...p, inicio: null }, "2026-12")).toBeNull();
    expect(restante(p, 0)).toBe(600 + 59 * 100);
    expect(restante(p, 1)).toBe(59 * 100);
    expect(restante(p, 60)).toBe(0);
    expect(somarMeses("2026-11", 2)).toBe("2027-01");
    expect(mesesEntre("2026-11", "2027-01")).toBe(2);
  });
});

describe("categorizar", () => {
  it("separa nas categorias da planilha", () => {
    expect(categorizar("Anúncios Meta", "operacao")).toBe("anuncios");
    expect(categorizar("Anúncios TikTok")).toBe("anuncios");
    expect(categorizar("iFood")).toBe("comida");
    expect(categorizar("iFood Club")).toBe("assinaturas");
    expect(categorizar("Pix Marketplace")).toBe("lazer");
    expect(categorizar("Drogasil")).toBe("saude");
    expect(categorizar("Mari Mello Beauty (manicure)")).toBe("cuidados");
    expect(categorizar("Shopee – amigo oculto")).toBe("presentes");
    expect(categorizar("Internet")).toBe("casa");
    expect(categorizar("MEI")).toBe("trabalho");
    expect(categorizar("Uber")).toBe("transporte");
    expect(categorizar("Pix Maria")).toBe("pessoas");
    expect(categorizar("Pix Banco Inter")).toBe("outros");
    expect(categorizar("Fatura do cartão")).toBe("cartao");
    expect(categorizar("Serasa (acordo quitado)")).toBe("dividas");
    expect(categorizar("Mercado Livre")).toBe("lazer");
    expect(categorizar("Supermercado")).toBe("mercado");
    expect(categorizar("Combustível")).toBe("transporte");
    expect(categorizar("Coisa nova", "operacao")).toBe("trabalho");
    expect(categorizar("Coisa nova")).toBe("outros");
  });
});

import { encerrarEm } from "./calc";
describe("encerrarEm (apagar conta fixa)", () => {
  const c = { id: 1, grupo: "pessoal" as const, item: "Assinatura", valor: 50, dia: null, exemplo: 0, inicio: "2026-10" };
  it("mantém até o último mês pago", () => {
    expect(encerrarEm(c, ["2026-11", "2026-12", "2026-10"])).toBe("2026-12");
    expect(encerrarEm({ ...c, fim: "2027-06" }, ["2026-12"])).toBe("2026-12");
  });
  it("apaga de vez se nunca foi paga ou se já tinha terminado", () => {
    expect(encerrarEm(c, [])).toBeNull();
    expect(encerrarEm({ ...c, inicio: "2027-01" }, ["2026-12"])).toBeNull();
    expect(encerrarEm({ ...c, fim: "2026-12" }, ["2026-11", "2026-12", "2027-01"])).toBeNull();
  });
});
