import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { saldosTroco, type TrocoLancamento } from "@/lib/trocos";

export const CAIXA_KEY = ["caixa_movimentos"];
export const CAIXA_TOTAIS_KEY = ["caixa_totais"];
export const TROCOS_KEY = ["troco_lancamentos"];
export const diariaUsaCaixa = (selecionado: boolean) => selecionado;
export const trocoPorValorEntregue = (despesa: number, entregue: number) =>
  Math.round(Math.max(0, entregue - despesa) * 100) / 100;

export type TipoCaixa =
  | "suprimento"
  | "devolucao_principal"
  | "despesa_viagem"
  | "recebimento_troco"
  | "pagamento_reembolso";

export interface CaixaMovimento {
  id: string;
  tipo: TipoCaixa;
  data: string;
  hora: string;
  valor: number;
  valorDespesa: number;
  valorTroco: number;
  colaborador: string;
  viagem: string;
  descricao: string;
  observacao: string;
  diariaGrupoId: string | null;
  trocoLancamentoId: string | null;
  createdAt: number;
}

export interface CaixaTotais {
  saldo: number;
  gastoHoje: number;
  gastoMes: number;
  suprimentosHoje: number;
  devolucoesHoje: number;
}

export const TIPOS_CAIXA: Record<TipoCaixa, string> = {
  suprimento: "Suprimento da firma",
  devolucao_principal: "Devolução à firma",
  despesa_viagem: "Despesa de viagem",
  recebimento_troco: "Troco recebido",
  pagamento_reembolso: "Reembolso pago",
};

export const ehEntradaCaixa = (tipo: TipoCaixa) =>
  tipo === "suprimento" || tipo === "recebimento_troco";

export function dataLocal() {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}

export function horaLocal() {
  return new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function valoresDespacho(linhas: { valor: number; troco?: number | null }[]) {
  const despesa = linhas.reduce((s, l) => s + l.valor, 0);
  const troco = linhas.reduce((s, l) => s + Math.max(0, l.troco ?? 0), 0);
  return { despesa, troco, entregue: despesa + troco };
}

export function saldoCaixa(movimentos: Pick<CaixaMovimento, "tipo" | "valor">[]) {
  return movimentos.reduce((s, m) => s + (ehEntradaCaixa(m.tipo) ? m.valor : -m.valor), 0);
}

export function saldosAposMovimento(movimentos: CaixaMovimento[]) {
  const ordenados = [...movimentos].sort(
    (a, b) => a.data.localeCompare(b.data) || a.hora.localeCompare(b.hora) || a.createdAt - b.createdAt,
  );
  let saldo = 0;
  const mapa = new Map<string, number>();
  for (const m of ordenados) {
    saldo += ehEntradaCaixa(m.tipo) ? m.valor : -m.valor;
    mapa.set(m.id, saldo);
  }
  return mapa;
}

async function fetchMovimentos(): Promise<CaixaMovimento[]> {
  const PAGE = 1000;
  const out: CaixaMovimento[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("caixa_movimentos")
      .select("*")
      .order("data", { ascending: false })
      .order("hora", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    out.push(...rows.map((r) => ({
      id: r.id,
      tipo: r.tipo as TipoCaixa,
      data: r.data,
      hora: r.hora,
      valor: Number(r.valor),
      valorDespesa: Number(r.valor_despesa),
      valorTroco: Number(r.valor_troco),
      colaborador: r.colaborador,
      viagem: r.viagem,
      descricao: r.descricao,
      observacao: r.observacao,
      diariaGrupoId: r.diaria_grupo_id,
      trocoLancamentoId: r.troco_lancamento_id,
      createdAt: new Date(r.created_at).getTime(),
    })));
    if (rows.length < PAGE) break;
  }
  return out;
}

async function fetchTotais(): Promise<CaixaTotais> {
  const { data, error } = await supabase.rpc("caixa_totais");
  if (error) throw error;
  const r = data?.[0];
  return {
    saldo: Number(r?.saldo ?? 0),
    gastoHoje: Number(r?.gasto_hoje ?? 0),
    gastoMes: Number(r?.gasto_mes ?? 0),
    suprimentosHoje: Number(r?.suprimentos_hoje ?? 0),
    devolucoesHoje: Number(r?.devolucoes_hoje ?? 0),
  };
}

async function fetchTrocos(): Promise<TrocoLancamento[]> {
  const PAGE = 1000;
  const out: TrocoLancamento[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("troco_lancamentos")
      .select("*")
      .order("data", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    out.push(...rows.map((r) => ({
      id: r.id,
      colaborador: r.colaborador,
      tipo: r.tipo as TrocoLancamento["tipo"],
      valor: Number(r.valor),
      data: r.data,
      motivo: r.motivo,
      viagem: r.viagem,
      caixaMovimentoId: r.caixa_movimento_id,
      diariaGrupoId: r.diaria_grupo_id,
    })));
    if (rows.length < PAGE) break;
  }
  return out;
}

export function useCaixa() {
  const qc = useQueryClient();
  const movimentosQ = useQuery({ queryKey: CAIXA_KEY, queryFn: fetchMovimentos });
  const totaisQ = useQuery({ queryKey: CAIXA_TOTAIS_KEY, queryFn: fetchTotais });
  const trocosQ = useQuery({ queryKey: TROCOS_KEY, queryFn: fetchTrocos });

  const refetch = useCallback(async () => {
    await Promise.all([
      qc.refetchQueries({ queryKey: CAIXA_KEY, type: "all" }, { throwOnError: true }),
      qc.refetchQueries({ queryKey: CAIXA_TOTAIS_KEY, type: "all" }, { throwOnError: true }),
      qc.refetchQueries({ queryKey: TROCOS_KEY, type: "all" }, { throwOnError: true }),
      qc.refetchQueries({ queryKey: ["diarias"], type: "all" }, { throwOnError: true }),
    ]);
  }, [qc]);

  const salvarSimples = useCallback(async (input: {
    tipo: "suprimento" | "devolucao_principal";
    valor: number;
    data: string;
    hora: string;
    observacao: string;
  }) => {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) throw new Error("Sessão expirada. Entre novamente.");
    const suprimento = input.tipo === "suprimento";
    const { data: salvo, error } = await supabase.from("caixa_movimentos").insert({
      user_id: u.user.id,
      tipo: input.tipo,
      valor: input.valor,
      data: input.data,
      hora: input.hora,
      descricao: suprimento ? "Dinheiro retirado do caixa principal" : "Dinheiro devolvido ao caixa principal",
      observacao: input.observacao,
    }).select("id").single();
    if (error) throw error;
    if (!salvo?.id) throw new Error("Não foi possível confirmar a movimentação.");
    await refetch();
  }, [refetch]);

  const registrarAcerto = useCallback(async (input: {
    colaborador: string;
    tipo: "pago_deve" | "pago_receber";
    valor: number;
    data: string;
    hora: string;
    viagem: string;
    motivo: string;
  }) => {
    const { error } = await supabase.rpc("caixa_registrar_acerto", {
      _colaborador: input.colaborador,
      _tipo: input.tipo,
      _valor: input.valor,
      _data: input.data,
      _hora: input.hora,
      _viagem: input.viagem,
      _motivo: input.motivo,
    });
    if (error) throw error;
    await refetch();
  }, [refetch]);

  const editarMovimento = useCallback(async (m: CaixaMovimento) => {
    const { error } = await supabase.rpc("caixa_editar_movimento", {
      _id: m.id, _valor: m.valor, _data: m.data, _hora: m.hora,
      _viagem: m.viagem, _descricao: m.descricao, _observacao: m.observacao,
    });
    if (error) throw error;
    await refetch();
  }, [refetch]);

  const movimentos = useMemo(() => movimentosQ.data ?? [], [movimentosQ.data]);
  const trocos = useMemo(() => trocosQ.data ?? [], [trocosQ.data]);
  const saldosTrocos = useMemo(() => saldosTroco(trocos), [trocos]);

  return {
    movimentos,
    trocos,
    saldosTrocos,
    totais: totaisQ.data ?? { saldo: 0, gastoHoje: 0, gastoMes: 0, suprimentosHoje: 0, devolucoesHoje: 0 },
    carregando: movimentosQ.isLoading || totaisQ.isLoading || trocosQ.isLoading,
    erro: movimentosQ.error ?? totaisQ.error ?? trocosQ.error,
    salvarSimples,
    editarMovimento,
    registrarAcerto,
    refetch,
  };
}
