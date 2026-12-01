import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pencil, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAccess } from "@/hooks/use-access";
import { useDiarias, type Colaborador } from "@/lib/diarias-store";
import { useFinanceiro, ehDespesaFuncionario, formatarData, formatarMoeda } from "@/lib/financeiro-store";
import { useViagens } from "@/lib/viagens-store";
import { saldosTroco, type TipoTroco } from "@/lib/trocos";

export const Route = createFileRoute("/_authenticated/funcionarios")({
  head: () => ({
    meta: [
      { title: "Funcionários · ERP Brasilia Metais" },
      { name: "description", content: "Cadastro de funcionários com despesas, viagens, trocos e reembolsos." },
      { property: "og:title", content: "Funcionários · ERP Brasilia Metais" },
      { property: "og:description", content: "Cadastro e relatório de cada funcionário." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: FuncionariosPage,
});

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
type Form = { nome: string; equipe: string; funcao: string; telefone: string; documento: string; observacao: string; ativo: boolean };
const vazio: Form = { nome: "", equipe: "", funcao: "", telefone: "", documento: "", observacao: "", ativo: true };

function FuncionariosPage() {
  const { somenteLeitura } = useAccess();
  const { colaboradores, equipes, diarias, salvarColaborador } = useDiarias();
  const { gastos } = useFinanceiro();
  const { viagens } = useViagens();
  const descQ = useQuery({
    queryKey: ["troco_lancamentos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("troco_lancamentos").select("colaborador,tipo,valor");
      if (error) throw error;
      return (data ?? []).map((r) => ({ colaborador: r.colaborador, tipo: r.tipo as TipoTroco, valor: Number(r.valor) }));
    },
  });
  const trocos = useMemo(() => saldosTroco(descQ.data ?? []), [descQ.data]);

  const [busca, setBusca] = useState("");
  const [mostrarInativos, setMostrarInativos] = useState(false);
  const [edit, setEdit] = useState<{ id?: string; f: Form } | null>(null);
  const [ver, setVer] = useState<Colaborador | null>(null);
  const [salvando, setSalvando] = useState(false);

  const lista = colaboradores.filter((c) => (mostrarInativos || c.ativo) && (!busca || norm(`${c.nome} ${c.funcao} ${c.equipe}`).includes(norm(busca))));

  function pendencias(c: Colaborador) {
    const t = trocos.find((r) => norm(r.colaborador) === norm(c.nome));
    const reemb = gastos.filter((g) => g.colaboradorId === c.id && g.reembolsoPendente).reduce((s, g) => s + g.valor, 0);
    return { troco: Math.max(0, t?.deve ?? 0), reemb: reemb + Math.max(0, t?.receber ?? 0) };
  }

  async function salvar() {
    if (!edit || !edit.f.nome.trim()) { toast.error("Informe o nome."); return; }
    setSalvando(true);
    try {
      const f = edit.f;
      await salvarColaborador({ nome: f.nome.trim(), equipe: f.equipe || null, funcao: f.funcao.trim(), telefone: f.telefone.trim(), documento: f.documento.trim(), observacao: f.observacao, ativo: f.ativo }, edit.id);
      toast.success("Funcionário salvo");
      setEdit(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="min-h-screen">
      <AppHeader title="Funcionários" />
      <main className="mx-auto max-w-6xl space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-60 flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Buscar nome, função ou equipe" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mostrarInativos} onChange={(e) => setMostrarInativos(e.target.checked)} />Mostrar inativos</label>
          {!somenteLeitura && <Button onClick={() => setEdit({ f: { ...vazio } })}><Plus className="mr-1 h-4 w-4" />Novo funcionário</Button>}
        </div>
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Nome</TableHead><TableHead>Função</TableHead><TableHead>Equipe</TableHead><TableHead className="text-right">Troco pendente</TableHead><TableHead className="text-right">Reembolso pendente</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {lista.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Nenhum funcionário.</TableCell></TableRow>}
              {lista.map((c) => {
                const p = pendencias(c);
                return (
                  <TableRow key={c.id} className="cursor-pointer" onClick={() => setVer(c)}>
                    <TableCell className="font-medium">{c.nome}{!c.ativo && <span className="ml-2 text-xs text-muted-foreground">(inativo)</span>}</TableCell>
                    <TableCell>{c.funcao || "—"}</TableCell>
                    <TableCell>{c.equipe || "—"}</TableCell>
                    <TableCell className={`text-right ${p.troco > 0 ? "text-destructive font-semibold" : ""}`}>{formatarMoeda(p.troco)}</TableCell>
                    <TableCell className={`text-right ${p.reemb > 0 ? "text-destructive font-semibold" : ""}`}>{formatarMoeda(p.reemb)}</TableCell>
                    <TableCell className="text-right">
                      {!somenteLeitura && (
                        <Button size="icon" variant="ghost" aria-label="Editar" onClick={(e) => { e.stopPropagation(); setEdit({ id: c.id, f: { nome: c.nome, equipe: c.equipe, funcao: c.funcao, telefone: c.telefone, documento: c.documento, observacao: c.observacao, ativo: c.ativo } }); }}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </main>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{edit?.id ? "Editar funcionário" : "Novo funcionário"}</DialogTitle></DialogHeader>
          {edit && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1 sm:col-span-2"><Label>Nome</Label><Input value={edit.f.nome} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, nome: e.target.value } })} /></div>
              <div className="grid gap-1"><Label>Função</Label><Input placeholder="Ex.: Motorista, Ajudante" value={edit.f.funcao} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, funcao: e.target.value } })} /></div>
              <div className="grid gap-1"><Label>Equipe</Label>
                <select className="h-9 rounded-md border bg-background px-3 text-sm" value={edit.f.equipe} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, equipe: e.target.value } })}>
                  <option value="">Sem equipe</option>
                  {equipes.map((q) => <option key={q} value={q}>{q}</option>)}
                </select>
              </div>
              <div className="grid gap-1"><Label>Telefone</Label><Input value={edit.f.telefone} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, telefone: e.target.value } })} /></div>
              <div className="grid gap-1"><Label>CPF / documento</Label><Input value={edit.f.documento} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, documento: e.target.value } })} /></div>
              <div className="grid gap-1 sm:col-span-2"><Label>Observações</Label><Textarea value={edit.f.observacao} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, observacao: e.target.value } })} /></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.f.ativo} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, ativo: e.target.checked } })} />Ativo</label>
            </div>
          )}
          <DialogFooter><Button disabled={salvando} onClick={() => void salvar()}>{salvando ? "Salvando..." : "Salvar"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!ver} onOpenChange={(o) => !o && setVer(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          {ver && <Relatorio c={ver} diarias={diarias} gastos={gastos} viagens={viagens} pend={pendencias(ver)} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Relatorio({ c, diarias, gastos, viagens, pend }: {
  c: Colaborador;
  diarias: ReturnType<typeof useDiarias>["diarias"];
  gastos: ReturnType<typeof useFinanceiro>["gastos"];
  viagens: ReturnType<typeof useViagens>["viagens"];
  pend: { troco: number; reemb: number };
}) {
  const n = norm(c.nome);
  const ds = diarias.filter((d) => norm(d.colaborador) === n).sort((a, b) => b.data.localeCompare(a.data));
  const gs = gastos.filter((g) => g.colaboradorId === c.id || (ehDespesaFuncionario(g.categoria) && !g.colaboradorId && norm(g.descricao).includes(n)));
  const vs = viagens.filter((v) => norm(v.motorista) === n).sort((a, b) => b.data.localeCompare(a.data));
  const totalD = ds.reduce((s, d) => s + d.valor, 0);
  const totalG = gs.reduce((s, g) => s + g.valor, 0);
  return (
    <div className="space-y-4">
      <DialogHeader><DialogTitle>{c.nome}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">{[c.funcao, c.equipe, c.telefone, c.documento].filter(Boolean).join(" · ") || "Sem dados extras"}</p>
      <div className="grid gap-2 sm:grid-cols-4">
        <Box l="Despesas" v={formatarMoeda(totalG)} />
        <Box l="Diárias" v={`${ds.length} · ${formatarMoeda(totalD)}`} />
        <Box l="Troco pendente" v={formatarMoeda(pend.troco)} alerta={pend.troco > 0} />
        <Box l="Reembolso pendente" v={formatarMoeda(pend.reemb)} alerta={pend.reemb > 0} />
      </div>
      <Secao t="Despesas">
        {gs.length === 0 ? <Vazio /> : gs.map((g) => (
          <Linha key={g.id} a={`${formatarData(g.data)} · ${g.descricao || g.categoria}${g.reembolsoPendente ? " · reembolso pendente" : ""}`} b={formatarMoeda(g.valor)} alerta={!!g.reembolsoPendente} />
        ))}
      </Secao>
      <Secao t="Viagens (diárias)">
        {ds.length === 0 ? <Vazio /> : ds.slice(0, 100).map((d) => (
          <Linha key={d.id} a={`${formatarData(d.data)} · ${d.destino || "—"} · ${d.tipo}`} b={formatarMoeda(d.valor)} />
        ))}
      </Secao>
      <Secao t="Trajetos como motorista">
        {vs.length === 0 ? <Vazio /> : vs.slice(0, 100).map((v) => (
          <Linha key={v.id} a={`${formatarData(v.data)} · ${v.origem} → ${v.destino}`} b={v.distanciaKm ? `${Math.round(v.distanciaKm)} km` : ""} />
        ))}
      </Secao>
      {c.observacao && <p className="text-sm">{c.observacao}</p>}
    </div>
  );
}

const Box = ({ l, v, alerta }: { l: string; v: string; alerta?: boolean }) => (
  <div className="rounded-md border bg-card p-3"><div className="text-xs text-muted-foreground">{l}</div><div className={`font-semibold ${alerta ? "text-destructive" : ""}`}>{v}</div></div>
);
const Secao = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <div><h3 className="mb-1 font-semibold">{t}</h3><div className="divide-y rounded-md border">{children}</div></div>
);
const Linha = ({ a, b, alerta }: { a: string; b: string; alerta?: boolean }) => (
  <div className={`flex justify-between gap-2 px-3 py-1.5 text-sm ${alerta ? "text-destructive" : ""}`}><span>{a}</span><span className="shrink-0">{b}</span></div>
);
const Vazio = () => <div className="px-3 py-2 text-sm text-muted-foreground">Nada registrado.</div>;
