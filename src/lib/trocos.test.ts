import { describe, expect, it } from "vitest";
import { resumirTrocos } from "./trocos";
describe("resumirTrocos", () => {
  it("desconto parcial deixa saldo restante", () => {
    const r = resumirTrocos([{ colaborador: "Adelson", troco: 200 }], [{ colaborador: "adelson", valor: 50 }]);
    expect(r[0]).toMatchObject({ gerado: 200, descontado: 50, saldo: 150, status: "parcial" });
  });
  it("desconto total quita", () => {
    const r = resumirTrocos([{ colaborador: "Peteca", troco: 80 }], [{ colaborador: "Peteca", valor: 80 }]);
    expect(r[0]?.status).toBe("quitado");
  });
});
import { saldosTroco } from "./trocos";
describe("saldosTroco", () => {
  it("deve menos devolvido e receber menos pago, por colaborador", () => {
    const r = saldosTroco([
      { colaborador: "Adelson", tipo: "deve", valor: 200 },
      { colaborador: "adelson", tipo: "pago_deve", valor: 50 },
      { colaborador: "Adelson", tipo: "receber", valor: 30 },
    ]);
    expect(r[0]).toMatchObject({ deve: 150, receber: 30, liquido: -120 });
  });
  it("reembolso pago zera a receber", () => {
    const r = saldosTroco([{ colaborador: "Peteca", tipo: "receber", valor: 80 }, { colaborador: "Peteca", tipo: "pago_receber", valor: 80 }]);
    expect(r[0]?.receber).toBe(0);
  });
});
