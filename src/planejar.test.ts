import { describe, expect, it } from "vitest";
import { mesDaFatura } from "./planejar";

// Casos tirados da aba DEZ. 26 da planilha: todas essas compras caem na fatura de dezembro.
describe("mesDaFatura", () => {
  const bb = { id: 1, fechamento: 28, vencimento: null };
  const bradesco = { id: 2, fechamento: 25, vencimento: null };
  const picpay = { id: 3, fechamento: 4, vencimento: null };

  it("cartão que fecha no fim do mês é pago no mês seguinte", () => {
    expect(mesDaFatura("2026-10-31", bb)).toBe("2026-12");
    expect(mesDaFatura("2026-11-19", bb)).toBe("2026-12");
    expect(mesDaFatura("2026-10-27", bradesco)).toBe("2026-12");
    expect(mesDaFatura("2026-11-05", bradesco)).toBe("2026-12");
  });
  it("cartão que fecha no começo do mês é pago no mesmo mês do fechamento", () => {
    expect(mesDaFatura("2026-11-04", picpay)).toBe("2026-12"); // no dia do fechamento já vai pra próxima
    expect(mesDaFatura("2026-11-25", picpay)).toBe("2026-12");
    expect(mesDaFatura("2026-12-20", picpay)).toBe("2027-01");
  });
  it("usa o dia de vencimento quando existe", () => {
    expect(mesDaFatura("2026-12-10", { id: 4, fechamento: 15, vencimento: 22 })).toBe("2026-12");
    expect(mesDaFatura("2026-12-10", { id: 4, fechamento: 15, vencimento: 5 })).toBe("2027-01");
  });
  it("sem cartão ou sem fechamento, fica no mês da compra", () => {
    expect(mesDaFatura("2026-12-10", null)).toBe("2026-12");
    expect(mesDaFatura("2026-12-10", { id: 5, fechamento: null, vencimento: null })).toBe("2026-12");
  });
});

import { ajustarOrcamento } from "./planejar";
describe("ajustarOrcamento", () => {
  it("estouro sai da folga das outras categorias, proporcional", () => {
    const r = ajustarOrcamento([
      { categoria: "mercado", orcado: 100, realizado: 130 },
      { categoria: "transporte", orcado: 100, realizado: 40 },
      { categoria: "lazer", orcado: 100, realizado: 80 },
    ], 500, 1000);
    expect(r.resumo).toMatchObject({ estouro: 30, deCategorias: 30, daReserva: 0, reservaAjustada: 500 });
    expect(r.orcamento.find((x: { categoria: string }) => x.categoria === "transporte")!.ajustado).toBe(77.5);
    expect(r.orcamento.find((x: { categoria: string }) => x.categoria === "lazer")!.ajustado).toBe(92.5);
    expect(r.livre).toBe(50);
  });
  const linhas = () => [
    { categoria: "mercado", orcado: 100, realizado: 150 },
    { categoria: "lazer", orcado: 100, realizado: 90 },
    { categoria: "outros", orcado: 0, realizado: 20 },
  ];
  it("limites todos usados: pode gastar zera e o resto sai da reserva", () => {
    const r = ajustarOrcamento(linhas(), 200, 140);
    expect(r.resumo).toMatchObject({ estouro: 70, deCategorias: 10, deSobra: 0, daReserva: 60, reservaAjustada: 140, descoberto: 0 });
    expect(r.livre).toBe(0);
  });
  it("dinheiro sem destino volta para a reserva, até o valor planejado", () => {
    const parte = ajustarOrcamento(linhas(), 200, 170);
    expect(parte.resumo).toMatchObject({ deSobra: 30, daReserva: 30, reservaAjustada: 170 });
    expect(parte.livre).toBe(0);
    const tudo = ajustarOrcamento(linhas(), 200, 300);
    expect(tudo.resumo).toMatchObject({ deSobra: 60, daReserva: 0, reservaAjustada: 200 });
  });
  it("pode gastar é o que resta dos limites, até o dinheiro que sobra", () => {
    const l = [{ categoria: "mercado", orcado: 300, realizado: 100 }, { categoria: "lazer", orcado: 100, realizado: 50 }];
    expect(ajustarOrcamento(l, 200, 1000).livre).toBe(250);
    expect(ajustarOrcamento(l, 200, 300).livre).toBe(100);
  });
});
