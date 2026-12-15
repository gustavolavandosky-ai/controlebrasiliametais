export interface TrocoDesconto { id: string; colaborador: string; data: string; valor: number; forma: string; observacao: string }
export interface ResumoTroco { colaborador: string; gerado: number; descontado: number; saldo: number; status: "pendente" | "parcial" | "quitado" }

export const FORMAS_TROCO: Record<string, string> = {
  desconto_diaria: "Descontado na diária",
  devolucao: "Devolveu (dinheiro/Pix)",
  outro: "Outro acerto",
};

/** Agrupa troco gerado nas diárias menos descontos, por colaborador. */
export function resumirTrocos(
  diarias: { colaborador: string; troco: number | null }[],
  descontos: Pick<TrocoDesconto, "colaborador" | "valor">[],
): ResumoTroco[] {
  const m = new Map<string, ResumoTroco>();
  const get = (c: string) => {
    const k = c.trim();
    let r = m.get(k.toUpperCase());
    if (!r) { r = { colaborador: k, gerado: 0, descontado: 0, saldo: 0, status: "pendente" }; m.set(k.toUpperCase(), r); }
    return r;
  };
  for (const d of diarias) if (d.troco && d.troco > 0) get(d.colaborador).gerado += d.troco;
  for (const x of descontos) get(x.colaborador).descontado += x.valor;
  const out = [...m.values()].map((r) => {
    const saldo = Math.round((r.gerado - r.descontado) * 100) / 100;
    const status: ResumoTroco["status"] = saldo <= 0 ? "quitado" : r.descontado > 0 ? "parcial" : "pendente";
    return { ...r, saldo, status };
  });
  return out.sort((a, b) => b.saldo - a.saldo || a.colaborador.localeCompare(b.colaborador));
}

// ===== Controle novo (troco_lancamentos), começa do zero =====
export type TipoTroco = "deve" | "receber" | "pago_deve" | "pago_receber";
export const TIPOS_TROCO: Record<TipoTroco, string> = {
  deve: "Deve (pegou troco/adiantamento)",
  pago_deve: "Devolveu / foi descontado",
  receber: "Tem a receber (reembolso)",
  pago_receber: "Reembolso pago",
};
export interface TrocoLancamento {
  id: string;
  colaborador: string;
  tipo: TipoTroco;
  valor: number;
  data: string;
  motivo: string;
  viagem: string;
  caixaMovimentoId: string | null;
  diariaGrupoId: string | null;
}
export interface SaldoTroco { colaborador: string; deve: number; receber: number; liquido: number }

const r2 = (n: number) => Math.round(n * 100) / 100;
/** deve = deve − devolvido; receber = a receber − pago; líquido = receber − deve (positivo: empresa deve a ele). */
export function saldosTroco(ls: Pick<TrocoLancamento, "colaborador" | "tipo" | "valor">[]): SaldoTroco[] {
  const m = new Map<string, SaldoTroco>();
  for (const l of ls) {
    const k = l.colaborador.trim().toUpperCase();
    let s = m.get(k);
    if (!s) { s = { colaborador: l.colaborador.trim(), deve: 0, receber: 0, liquido: 0 }; m.set(k, s); }
    if (l.tipo === "deve") s.deve += l.valor;
    else if (l.tipo === "pago_deve") s.deve -= l.valor;
    else if (l.tipo === "receber") s.receber += l.valor;
    else s.receber -= l.valor;
  }
  return [...m.values()].map((s) => ({ ...s, deve: r2(s.deve), receber: r2(s.receber), liquido: r2(s.receber - s.deve) }))
    .sort((a, b) => b.deve + b.receber - (a.deve + a.receber) || a.colaborador.localeCompare(b.colaborador));
}
