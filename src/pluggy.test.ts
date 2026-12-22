import { describe, expect, it } from "vitest";
import { classificar } from "./pluggy";

const d = (description: string, amount: number) => classificar({ description, amount, type: amount < 0 ? "DEBIT" : "CREDIT" });

describe("classificar (extrato do banco)", () => {
  it("separa entradas, gastos, contas fixas e o que ignora", () => {
    expect(d("Pix recebido de 12.345.678 MARIA DA SILVA", 250)).toEqual({ acao: "entrada", descricao: "Pix de Maria Da Silva" });
    expect(d("PAGTO SALARIO EMPRESA X", 3200)).toEqual({ acao: "entrada", descricao: "Salário" });
    expect(d("Pix enviado para FACEBOOK SERVICOS ONLINE DO BRASIL LTDA.", -1000)).toEqual({ acao: "gasto", descricao: "Anúncios Meta" });
    expect(d("Pix enviado para JOAO PEREIRA", -300)).toEqual({ acao: "gasto", descricao: "Pix Joao Pereira" });
    expect(d("Pix enviado para 55.643.495 LOJA EXEMPLO LTDA", -207)).toEqual({ acao: "gasto", descricao: "Pix Loja Exemplo" });
    expect(d("PADARIA CENTRAL SAOPAULO BRA. Cartão 1234", -32.5)).toEqual({ acao: "gasto", descricao: "Padaria Central" });
    expect(d("CONDOMINIO RESIDENCIAL", -876.18).acao).toBe("pagar-fixa");
    expect(d("CDB LIM.GARANT.", -500).acao).toBe("ignorar");
    expect(d("PAGTO PIX AUT EXT", -103.4)).toEqual({ acao: "gasto", descricao: "Pix automático (assinatura)" });
  });
});

import { classificar as cls } from "./pluggy";
describe("pagamento de fatura", () => {
  it("não vira gasto (as compras já estão nos cartões)", () => {
    for (const d of ["PAGTO FATURA CARTAO", "PAGAMENTO DE FATURA", "FAT CARTAO PICPAY"]) {
      expect(cls({ description: d, amount: -500, type: "DEBIT" }).acao).toBe("ignorar");
    }
  });
});

import { cobertosNaMao } from "./pluggy";
describe("cobertosNaMao", () => {
  const manuais = [{ data: "2026-12-01", valor: 300, banco: "PicPay" }];
  const ap = (id: string, data: string, valor: number, sinal: 1 | -1 = 1) => ({ id, data, valor, banco: "PicPay", sinal });
  it("um lançamento à mão cobre os depósitos próximos que somam o valor", () => {
    expect([...cobertosNaMao(manuais, [ap("a", "2026-12-02", 100), ap("b", "2026-12-04", 200)])]).toEqual(["a", "b"]);
  });
  it("não engole um depósito de semanas depois", () => {
    expect(cobertosNaMao(manuais, [ap("c", "2026-12-22", 50)]).size).toBe(0);
  });
  it("não mistura retirada com depósito", () => {
    expect(cobertosNaMao(manuais, [ap("d", "2026-12-02", 50, -1)]).size).toBe(0);
  });
});
