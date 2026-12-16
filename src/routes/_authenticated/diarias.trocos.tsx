import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ArrowLeft, HandCoins, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAccess } from "@/hooks/use-access";
import { formatarData, formatarMoeda, useDiarias } from "@/lib/diarias-store";
import { saldosTroco, TIPOS_TROCO, type TipoTroco, type TrocoLancamento } from "@/lib/trocos";

export const Route = createFileRoute("/_authenticated/diarias/trocos")({
  head: () => ({
    meta: [
      { title: "Controle de Trocos · ERP Brasilia Metais" },
      { name: "description", content: "Quanto cada funcionário deve e tem a receber, com motivo e viagem." },
      { property: "og:title", content: "Controle de Trocos · ERP Brasilia Metais" },
      { property: "og:description", content: "Saldos de troco e reembolso por funcionário." },
    ],
  }),
  component: TrocosPage,
});

export const TROCO_KEY = ["troco_lancamentos"];
const hoje = () => new Date().toISOString().slice(0, 10);
type Form = { id?: string; colaborador: string; tipo: TipoTroco; valor: string; data: string; motivo: string; viagem: string };
const novo = (colaborador = "", tipo: TipoTroco = "deve"): Form => ({ colaborador, tipo, valor: "", data: hoje(), motivo: "", viagem: "" });
const corTipo: Record<TipoTroco, string> = { deve: "text-destructive", pago_deve: "text-primary", receber: "text-amber-400", pago_receber: "text-primary" };

function TrocosPage() {
  const { somenteLeitura } = useAccess();
  const { colaboradores } = useDiarias();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: TROCO_KEY,
    queryFn: async (): Promise<TrocoLancamento[]> => {
      const PAGE = 1000;
      const out: TrocoLancamento[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("troco_lancamentos").select("*").order("data", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, from + PAGE - 1);
        if (error) throw error;
        const rows = data ?? [];
        out.push(...rows.map((r) => ({ id: r.id, colaborador: r.colaborador, tipo: r.tipo as TipoTroco, valor: Number(r.valor), data: r.data, motivo: r.motivo, viagem: r.viagem, caixaMovimentoId: r.caixa_movimento_id, diariaGrupoId: r.diaria_grupo_id })));
        if (rows.length < PAGE) break;
      }
      return out;
    },
  });
  const lanc = q.data ?? [];
  const saldos = useMemo(() => saldosTroco(lanc), [lanc]);
  const [mostrarZerados, setMostrarZerados] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [hist, setHist] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const totDeve = saldos.reduce((s, r) => s + Math.max(0, r.deve), 0);
  const totReceber = saldos.reduce((s, r) => s + Math.max(0, r.receber), 0);
  const lista = saldos.filter((r) => mostrarZerados || r.deve !== 0 || r.receber !== 0);
  const nomes = colaboradores.filter((c) => c.ativo).map((c) => c.nome);

  async function salvar() {
    if (!form || salvando) return;
    const v = Number(form.valor.replace(",", "."));
    if (!form.colaborador.trim()) { toast.error("Informe o funcionário."); return; }
    if (!isFinite(v) || v <= 0) { toast.error("Informe um valor maior que zero."); return; }
    setSalvando(true);
    try {
      if (!form.id && (form.tipo === "pago_deve" || form.tipo === "pago_receber")) {
        const { error } = await supabase.rpc("caixa_registrar_acerto", {
          _colaborador: form.colaborador.trim(),
          _tipo: form.tipo,
          _valor: v,
          _data: form.data,
          _hora: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false }),
          _viagem: form.viagem,
          _motivo: form.motivo,
        });
        if (error) throw error;
        await Promise.all([
          qc.invalidateQueries({ queryKey: TROCO_KEY }),
          qc.invalidateQueries({ queryKey: ["caixa_movimentos"] }),
          qc.invalidateQueries({ queryKey: ["caixa_totais"] }),
        ]);
        toast.success(form.tipo === "pago_deve" ? "Troco recebido no Caixa de Viagens." : "Reembolso pago pelo Caixa de Viagens.");
        setForm(null);
        return;
      }
      const row = { colaborador: form.colaborador.trim(), tipo: form.tipo, valor: v, data: form.data, motivo: form.motivo, viagem: form.viagem };
      if (form.id) {
        const { error } = await supabase.from("troco_lancamentos").update(row).eq("id", form.id);
        if (error) throw error;
      } else {
        const { data: u } = await supabase.auth.getUser();
        if (!u.user) throw new Error("Sessão expirada.");
        const { error } = await supabase.from("troco_lancamentos").insert({ ...row, user_id: u.user.id });
        if (error) throw error;
      }
      await qc.invalidateQueries({ queryKey: TROCO_KEY });
      toast.success(form.id ? "Lançamento atualizado." : "Lançamento registrado.");
      setForm(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Erro ao salvar."); }
    finally { setSalvando(false); }
  }

  async function excluir(id: string) {
    if (!confirm("Excluir este lançamento?")) return;
    const { error } = await supabase.from("troco_lancamentos").delete().eq("id", id);
    if (error) { toast.error(error.message); return; }
    await qc.invalidateQueries({ queryKey: TROCO_KEY });
    toast.success("Lançamento excluído.");
  }

  const histItens = hist ? lanc.filter((l) => l.colaborador.trim().toUpperCase() === hist.toUpperCase()) : [];

  return (
    <div className="min-h-screen">
      <AppHeader title="Controle de Trocos" />
      <main className="mx-auto max-w-6xl space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button asChild variant="outline" size="sm"><Link to="/diarias"><ArrowLeft className="mr-2 h-4 w-4" />Voltar às diárias</Link></Button>
          <div className="flex gap-2">
            <Button asChild size="sm" variant="outline"><Link to="/caixa"><HandCoins className="mr-2 h-4 w-4" />Caixa de Viagens</Link></Button>
            {!somenteLeitura && <Button size="sm" onClick={() => setForm(novo())}><Plus className="mr-2 h-4 w-4" />Novo lançamento</Button>}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Resumo label="Funcionários devem" valor={formatarMoeda(totDeve)} cls="text-destructive" />
          <Resumo label="Funcionários a receber" valor={formatarMoeda(totReceber)} cls="text-amber-400" />
          <Resumo label="Com pendência" valor={String(saldos.filter((r) => r.deve > 0 || r.receber > 0).length)} cls="" />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={mostrarZerados} onChange={(e) => setMostrarZerados(e.target.checked)} /> Mostrar quem está zerado
        </label>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Funcionário</TableHead><TableHead className="text-right">Deve</TableHead>
              <TableHead className="text-right">A receber</TableHead><TableHead className="text-right">Saldo</TableHead>
              <TableHead className="text-right">Ações</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {lista.length === 0 && <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">{q.isLoading ? "Carregando..." : "Nenhum lançamento. Use \"Novo lançamento\" para começar."}</TableCell></TableRow>}
              {lista.map((r) => (
                <TableRow key={r.colaborador}>
                  <TableCell className="font-medium">{r.colaborador}</TableCell>
                  <TableCell className={`text-right font-mono ${r.deve > 0 ? "text-destructive font-semibold" : ""}`}>{formatarMoeda(r.deve)}</TableCell>
                  <TableCell className={`text-right font-mono ${r.receber > 0 ? "text-amber-400 font-semibold" : ""}`}>{formatarMoeda(r.receber)}</TableCell>
                  <TableCell className="text-right text-sm">{r.liquido === 0 ? "Zerado" : r.liquido < 0 ? `Deve ${formatarMoeda(-r.liquido)}` : `Receber ${formatarMoeda(r.liquido)}`}</TableCell>
                  <TableCell className="space-x-2 whitespace-nowrap text-right">
                    <Button size="sm" variant="outline" onClick={() => setHist(r.colaborador)}>Histórico</Button>
                    {!somenteLeitura && <Button size="sm" onClick={() => setForm(novo(r.colaborador, r.deve > 0 ? "pago_deve" : r.receber > 0 ? "pago_receber" : "deve"))}>Lançar</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </main>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{form?.id ? "Editar lançamento" : "Novo lançamento"}</DialogTitle></DialogHeader>
          {form && <div className="grid gap-3">
            <div><Label htmlFor="troco-funcionario">Funcionário</Label>
              <Input id="troco-funcionario" list="troco-funcionarios" value={form.colaborador} onChange={(e) => setForm({ ...form, colaborador: e.target.value })} />
              <datalist id="troco-funcionarios">{nomes.map((n) => <option key={n} value={n} />)}</datalist></div>
            <div><Label htmlFor="troco-tipo">Tipo</Label>
              <select id="troco-tipo" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoTroco })}>
                {Object.entries(TIPOS_TROCO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="troco-valor">Valor (R$)</Label><Input id="troco-valor" inputMode="decimal" value={form.valor} onChange={(e) => setForm({ ...form, valor: e.target.value })} /></div>
              <div><Label htmlFor="troco-data">Data</Label><Input id="troco-data" type="date" value={form.data} onChange={(e) => setForm({ ...form, data: e.target.value })} /></div>
            </div>
            <div><Label htmlFor="troco-viagem">Viagem / cliente</Label><Input id="troco-viagem" value={form.viagem} placeholder="Ex.: viagem Tamires 10/11" onChange={(e) => setForm({ ...form, viagem: e.target.value })} /></div>
            <div><Label htmlFor="troco-motivo">Motivo / descrição</Label><Textarea id="troco-motivo" value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} /></div>
          </div>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
            <Button onClick={salvar} disabled={salvando}>{salvando ? "Salvando..." : "Salvar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!hist} onOpenChange={(o) => !o && setHist(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>Histórico · {hist}</DialogTitle></DialogHeader>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {histItens.length === 0 && <p className="text-sm text-muted-foreground">Sem lançamentos.</p>}
            {histItens.map((l) => (
              <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border p-2 text-sm">
                <div className="min-w-0">
                  <div><span className={`font-semibold ${corTipo[l.tipo]}`}>{TIPOS_TROCO[l.tipo]}</span> · {formatarMoeda(l.valor)} · {formatarData(l.data)}</div>
                  {(l.viagem || l.motivo) && <div className="text-muted-foreground">{[l.viagem, l.motivo].filter(Boolean).join(" — ")}</div>}
                  {(l.caixaMovimentoId || l.diariaGrupoId) && <div className="mt-1 text-xs text-primary">Integrado ao Caixa de Viagens</div>}
                </div>
                {!somenteLeitura && !l.caixaMovimentoId && !l.diariaGrupoId && <div className="flex shrink-0 gap-1">
                  <Button size="icon" variant="ghost" aria-label="Editar" onClick={() => { setHist(null); setForm({ id: l.id, colaborador: l.colaborador, tipo: l.tipo, valor: String(l.valor), data: l.data, motivo: l.motivo, viagem: l.viagem }); }}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label="Excluir" onClick={() => excluir(l.id)}><Trash2 className="h-4 w-4" /></Button>
                </div>}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Resumo({ label, valor, cls }: { label: string; valor: string; cls: string }) {
  return <div className="rounded-lg border bg-card p-4"><div className="text-xs text-muted-foreground">{label}</div><div className={`mt-1 text-2xl font-bold ${cls}`}>{valor}</div></div>;
}
