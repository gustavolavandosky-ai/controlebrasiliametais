import { describe, expect, it } from "vitest";
import { diariaUsaCaixa, saldoCaixa, saldosAposMovimento, trocoPorValorEntregue, valoresDespacho, type CaixaMovimento } from "./caixa";

describe("Caixa de Viagens", () => {
  it("torna o caixa obrigatório exatamente a partir de 14/12/2026", () => {
    expect(diariaUsaCaixa("2026-12-13")).toBe(false);
    expect(diariaUsaCaixa("2026-12-14")).toBe(true);
    expect(diariaUsaCaixa("2026-12-15")).toBe(true);
  });

  it("calcula dez de troco quando a despesa é quarenta e foram entregues cinquenta", () => {
    expect(trocoPorValorEntregue(40, 50)).toBe(10);
    expect(trocoPorValorEntregue(40, 40)).toBe(0);
  });

  it("valor exato da alimentação sai do caixa sem gerar troco", () => {
    expect(valoresDespacho([{ valor: 40, troco: null }])).toEqual({ despesa: 40, troco: 0, entregue: 40 });
  });

  it("somente a diferença entregue a mais vira troco pendente", () => {
    expect(valoresDespacho([{ valor: 40, troco: 10 }])).toEqual({ despesa: 40, troco: 10, entregue: 50 });
  });

  it("soma despesa e troco por pessoa em um despacho de equipe", () => {
    expect(valoresDespacho([{ valor: 40, troco: 10 }, { valor: 40, troco: null }])).toEqual({ despesa: 80, troco: 10, entregue: 90 });
  });

  it("calcula suprimento, despesa, recebimento de troco e devolução à firma", () => {
    const movimentos: Pick<CaixaMovimento, "tipo" | "valor">[] = [
      { tipo: "suprimento", valor: 500 },
      { tipo: "despesa_viagem", valor: 50 },
      { tipo: "recebimento_troco", valor: 10 },
      { tipo: "devolucao_principal", valor: 460 },
    ];
    expect(saldoCaixa(movimentos)).toBe(0);
  });

  it("reembolso pago reduz o dinheiro físico", () => {
    expect(saldoCaixa([{ tipo: "suprimento", valor: 100 }, { tipo: "pagamento_reembolso", valor: 30 }])).toBe(70);
  });

  it("guarda o saldo depois de cada movimentação em ordem cronológica", () => {
    const base = { hora: "08:00", valorDespesa: 0, valorTroco: 0, colaborador: "", viagem: "", descricao: "", observacao: "", diariaGrupoId: null, trocoLancamentoId: null };
    const movimentos: CaixaMovimento[] = [
      { ...base, id: "b", tipo: "despesa_viagem", data: "2026-12-15", valor: 50, createdAt: 2 },
      { ...base, id: "a", tipo: "suprimento", data: "2026-12-15", valor: 500, createdAt: 1 },
    ];
    const saldos = saldosAposMovimento(movimentos);
    expect(saldos.get("a")).toBe(500);
    expect(saldos.get("b")).toBe(450);
  });
});
