import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Coins, HandCoins, Plus, Pencil, WalletCards } from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/AppHeader";
import { DiariaSheet } from "@/components/DiariaSheet";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/hooks/use-access";
import { dataLocal, ehEntradaCaixa, horaLocal, saldosAposMovimento, TIPOS_CAIXA, useCaixa, type CaixaMovimento } from "@/lib/caixa";
import { formatarData, formatarMoeda, useDiarias, type Diaria } from "@/lib/diarias-store";

interface BuscaCaixa { periodo?: string; pagina?: number }

export const Route = createFileRoute("/_authenticated/caixa")({
  validateSearch: (search): BuscaCaixa => ({
    ...(typeof search["periodo"] === "string" ? { periodo: search["periodo"] } : {}),
    ...(typeof search["pagina"] === "number" ? { pagina: search["pagina"] } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Caixa de Viagens · ERP Brasilia Metais" },
      { name: "description", content: "Suprimentos, despesas de viagens, trocos, reembolsos e devoluções ao caixa principal." },
      { property: "og:title", content: "Caixa de Viagens · ERP Brasilia Metais" },
      { property: "og:description", content: "Controle do dinheiro operacional entregue às equipes e dos trocos recebidos." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CaixaPage,
});

type SimplesForm = { tipo: "suprimento" | "devolucao_principal"; valor: string; data: string; hora: string; observacao: string };
type AcertoForm = { tipo: "pago_deve" | "pago_receber"; colaborador: string; valor: string; data: string; hora: string; viagem: string; motivo: string };

const novoSimples = (tipo: SimplesForm["tipo"]): SimplesForm => ({ tipo, valor: "", data: dataLocal(), hora: horaLocal(), observacao: "" });
const novoAcerto = (tipo: AcertoForm["tipo"], colaborador = "", valor = ""): AcertoForm => ({ tipo, colaborador, valor, data: dataLocal(), hora: horaLocal(), viagem: "", motivo: "" });
const numero = (v: string) => Number(v.replace(",", "."));
const POR_PAGINA = 50;

function CaixaPage() {
  const { somenteLeitura } = useAccess();
  const { movimentos, saldosTrocos, totais, carregando, erro, salvarSimples, registrarAcerto, editarMovimento, refetch } = useCaixa();
  const { diarias } = useDiarias();
  const [editando, setEditando] = useState<CaixaMovimento | null>(null);
  const [valorEdicao, setValorEdicao] = useState("");
  const [grupoEdicao, setGrupoEdicao] = useState<Diaria[] | null>(null);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [simples, setSimples] = useState<SimplesForm | null>(null);
  const [acerto, setAcerto] = useState<AcertoForm | null>(null);
  const [despachoAberto, setDespachoAberto] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const periodo = ["hoje", "semana", "mes", "tudo"].includes(search.periodo ?? "") ? search.periodo ?? "hoje" : "hoje";
  const pagina = Math.max(1, Math.floor(search.pagina ?? 1));
  const hoje = dataLocal();
  const dinheiroNaRua = saldosTrocos.reduce((s, r) => s + Math.max(0, r.deve), 0);
  const reembolsosPendentes = saldosTrocos.reduce((s, r) => s + Math.max(0, r.receber), 0);

  const filtrados = useMemo(() => {
    let inicio = "";
    if (periodo === "hoje") inicio = hoje;
    if (periodo === "mes") inicio = hoje.slice(0, 8) + "01";
    if (periodo === "semana") {
      const d = new Date(`${hoje}T12:00:00`);
      d.setDate(d.getDate() - 6);
      const mes = String(d.getMonth() + 1).padStart(2, "0");
      const dia = String(d.getDate()).padStart(2, "0");
      inicio = `${d.getFullYear()}-${mes}-${dia}`;
    }
    return movimentos.filter((m) => !inicio || m.data >= inicio).sort(
      (a, b) => b.data.localeCompare(a.data) || b.hora.localeCompare(a.hora) || b.createdAt - a.createdAt,
    );
  }, [movimentos, periodo, hoje]);

  const saldos = useMemo(() => saldosAposMovimento(movimentos), [movimentos]);
  const paginas = Math.max(1, Math.ceil(filtrados.length / POR_PAGINA));
  const paginaAtual = Math.min(pagina, paginas);
  const extrato = filtrados.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA);

  const pendentesAcerto = acerto
    ? saldosTrocos.filter((s) => acerto.tipo === "pago_deve" ? s.deve > 0 : s.receber > 0)
    : [];
  const pendenciaSelecionada = acerto
    ? pendentesAcerto.find((s) => s.colaborador === acerto.colaborador)
    : undefined;
  const valorPendencia = acerto?.tipo === "pago_deve" ? pendenciaSelecionada?.deve ?? 0 : pendenciaSelecionada?.receber ?? 0;

  function mudarPeriodo(value: string) {
    void navigate({ to: ".", search: { periodo: value, pagina: 1 } });
  }

  function mudarPagina(value: number) {
    void navigate({ to: ".", search: { periodo, pagina: value } });
  }

  async function salvarMovimentoSimples() {
    if (!simples || salvando) return;
    const valor = numero(simples.valor);
    if (!Number.isFinite(valor) || valor <= 0) { toast.error("Informe um valor maior que zero."); return; }
    if (!simples.data || !simples.hora) { toast.error("Informe data e horário."); return; }
    setSalvando(true);
    try {
      await salvarSimples({ ...simples, valor });
      toast.success(simples.tipo === "suprimento" ? "Suprimento registrado no Caixa de Viagens." : "Devolução ao caixa principal registrada.");
      setSimples(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível salvar."); }
    finally { setSalvando(false); }
  }

  async function salvarAcerto() {
    if (!acerto || salvando) return;
    const valor = numero(acerto.valor);
    if (!acerto.colaborador) { toast.error("Escolha o funcionário."); return; }
    if (!Number.isFinite(valor) || valor <= 0) { toast.error("Informe um valor maior que zero."); return; }
    if (valor > valorPendencia + 0.001) { toast.error(`O valor não pode passar de ${formatarMoeda(valorPendencia)}.`); return; }
    setSalvando(true);
    try {
      await registrarAcerto({ ...acerto, valor });
      toast.success(acerto.tipo === "pago_deve" ? "Troco recebido e pendência atualizada." : "Reembolso pago e pendência atualizada.");
      setAcerto(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível registrar o acerto."); }
    finally { setSalvando(false); }
  }

  function abrirEdicao(m: CaixaMovimento) {
    if (m.diariaGrupoId) {
      const grupo = diarias.filter((d) => d.grupoId === m.diariaGrupoId);
      if (grupo.length === 0) { toast.error("Diárias vinculadas não encontradas. Atualize a tela."); return; }
      setGrupoEdicao(grupo);
      setDespachoAberto(true);
      return;
    }
    setEditando({ ...m });
    setValorEdicao(String(m.valor));
  }

  async function salvarEdicao() {
    if (!editando || salvando) return;
    const valor = numero(valorEdicao);
    if (!Number.isFinite(valor) || valor <= 0 || !editando.data || !editando.hora) {
      toast.error("Informe valor positivo, data e horário."); return;
    }
    setSalvando(true);
    try {
      await editarMovimento({ ...editando, valor });
      toast.success("Lançamento atualizado no Caixa e nos acertos vinculados.");
      setEditando(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível editar."); }
    finally { setSalvando(false); }
  }

  function abrirAcerto(tipo: AcertoForm["tipo"]) {
    const primeiro = saldosTrocos.find((s) => tipo === "pago_deve" ? s.deve > 0 : s.receber > 0);
    setAcerto(novoAcerto(tipo, primeiro?.colaborador ?? "", String(primeiro ? tipo === "pago_deve" ? primeiro.deve : primeiro.receber : "")));
  }

  return (
    <div className="min-h-screen bg-background">
      <AppHeader title="Caixa de Viagens" />
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold">Caixa operacional de viagens</h1>
            <p className="text-sm text-muted-foreground">Somente o dinheiro das equipes. O caixa principal da firma permanece separado.</p>
          </div>
          <Button asChild variant="outline" size="sm" className="shrink-0"><Link to="/diarias"><ArrowLeft className="mr-2 h-4 w-4" />Diárias</Link></Button>
        </div>

        {erro && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive bg-card p-4 text-sm"><span>Não foi possível carregar todos os valores do caixa.</span><Button variant="outline" size="sm" onClick={() => void refetch()}>Tentar novamente</Button></div>}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Cartao titulo="Saldo físico no caixa" valor={formatarMoeda(totais.saldo)} destaque={totais.saldo < 0 ? "negativo" : "positivo"} sub={totais.saldo < 0 ? "Negativo: confira os suprimentos" : "Dinheiro que deve estar com você"} />
          <Cartao titulo="Dinheiro na rua" valor={formatarMoeda(dinheiroNaRua)} destaque="negativo" sub="Trocos que os funcionários devem" />
          <Cartao titulo="Gasto em viagens hoje" valor={formatarMoeda(totais.gastoHoje)} sub={`${formatarMoeda(totais.suprimentosHoje)} recebidos da firma`} />
          <Cartao titulo="Gasto em viagens no mês" valor={formatarMoeda(totais.gastoMes)} sub={`${formatarMoeda(reembolsosPendentes)} em reembolsos pendentes`} />
        </div>

        {!somenteLeitura && <section className="rounded-lg border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold">Ações rápidas</h2>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setSimples(novoSimples("suprimento"))}><ArrowDownToLine className="mr-2 h-4 w-4" />Peguei da firma</Button>
            <Button variant="outline" onClick={() => setSimples(novoSimples("devolucao_principal"))}><ArrowUpFromLine className="mr-2 h-4 w-4" />Devolvi para a firma</Button>
            <Button variant="secondary" onClick={() => { setGrupoEdicao(null); setDespachoAberto(true); }}><Plus className="mr-2 h-4 w-4" />Novo despacho / viagem</Button>
            <Button variant="outline" onClick={() => abrirAcerto("pago_deve")}><HandCoins className="mr-2 h-4 w-4" />Receber troco</Button>
            <Button variant="outline" onClick={() => abrirAcerto("pago_receber")}><Coins className="mr-2 h-4 w-4" />Pagar reembolso</Button>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Devolvido à firma hoje: {formatarMoeda(totais.devolucoesHoje)}. A sangria serve somente para essa devolução.</p>
        </section>}

        <section className="overflow-hidden rounded-lg border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div><h2 className="flex items-center gap-2 text-sm font-semibold"><WalletCards className="h-4 w-4 text-primary" />Extrato do caixa</h2><p className="text-xs text-muted-foreground">O saldo de cada linha considera também as movimentações anteriores ao filtro.</p></div>
            <Select value={periodo} onValueChange={mudarPeriodo}><SelectTrigger className="w-40" aria-label="Período do extrato"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="hoje">Hoje</SelectItem><SelectItem value="semana">Últimos 7 dias</SelectItem><SelectItem value="mes">Este mês</SelectItem><SelectItem value="tudo">Todo o histórico</SelectItem></SelectContent></Select>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Data / hora</TableHead><TableHead>Movimentação</TableHead><TableHead>Funcionário / viagem</TableHead><TableHead>Detalhes</TableHead><TableHead className="text-right">Entrada</TableHead><TableHead className="text-right">Saída</TableHead><TableHead className="text-right">Saldo</TableHead><TableHead>Ações</TableHead></TableRow></TableHeader>
              <TableBody>
                {carregando && <TableRow><TableCell colSpan={8} className="py-10 text-center text-muted-foreground">Carregando movimentações...</TableCell></TableRow>}
                {!carregando && extrato.length === 0 && <TableRow><TableCell colSpan={8} className="py-10 text-center text-muted-foreground">Nenhuma movimentação neste período. Comece por “Peguei da firma”.</TableCell></TableRow>}
                {extrato.map((m) => {
                  const entrada = ehEntradaCaixa(m.tipo);
                  return <TableRow key={m.id}>
                    <TableCell className="whitespace-nowrap">{formatarData(m.data)}<span className="block text-xs text-muted-foreground">{m.hora}</span></TableCell>
                    <TableCell><span className={`font-medium ${entrada ? "text-positivo" : "text-negativo"}`}>{TIPOS_CAIXA[m.tipo]}</span>{m.tipo === "despesa_viagem" && <span className="mt-1 block text-xs text-muted-foreground">Despesa {formatarMoeda(m.valorDespesa)}{m.valorTroco > 0 ? ` · troco ${formatarMoeda(m.valorTroco)}` : " · sem troco"}</span>}</TableCell>
                    <TableCell className="max-w-48"><span className="block break-words">{m.colaborador || "—"}</span>{m.viagem && <span className="block break-words text-xs text-muted-foreground">{m.viagem}</span>}</TableCell>
                    <TableCell className="max-w-72"><span className="block break-words">{m.descricao || "—"}</span>{m.observacao && <span className="block break-words text-xs text-muted-foreground">{m.observacao}</span>}</TableCell>
                    <TableCell className="text-right font-mono text-positivo">{entrada ? `+ ${formatarMoeda(m.valor)}` : "—"}</TableCell>
                    <TableCell className="text-right font-mono text-negativo">{!entrada ? `− ${formatarMoeda(m.valor)}` : "—"}</TableCell>
                    <TableCell className="text-right font-mono font-semibold">{formatarMoeda(saldos.get(m.id) ?? 0)}</TableCell>
                    <TableCell>{!somenteLeitura && <Button variant="ghost" size="sm" aria-label={`Editar ${TIPOS_CAIXA[m.tipo]} ${m.id}`} onClick={() => abrirEdicao(m)}><Pencil className="mr-1 h-4 w-4" />Editar</Button>}</TableCell>
                  </TableRow>;
                })}
              </TableBody>
            </Table>
          </div>
          {paginas > 1 && <div className="flex items-center justify-between border-t p-3 text-sm"><span className="text-muted-foreground">Página {paginaAtual} de {paginas} · {filtrados.length} movimentações</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={paginaAtual <= 1} onClick={() => mudarPagina(paginaAtual - 1)}>Anterior</Button><Button variant="outline" size="sm" disabled={paginaAtual >= paginas} onClick={() => mudarPagina(paginaAtual + 1)}>Próxima</Button></div></div>}
        </section>
      </main>

      <Dialog open={!!simples} onOpenChange={(open) => !salvando && setSimples(open ? simples : null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{simples?.tipo === "suprimento" ? "Peguei da firma" : "Devolvi para a firma"}</DialogTitle><DialogDescription>{simples?.tipo === "suprimento" ? "Registre o dinheiro retirado do caixa principal e colocado no Caixa de Viagens." : "Registre somente a sobra devolvida ao caixa principal da firma."}</DialogDescription></DialogHeader>
          {simples && <div className="grid gap-3">
            <div><Label htmlFor="caixa-valor">Valor (R$)</Label><Input id="caixa-valor" autoFocus inputMode="decimal" value={simples.valor} onChange={(e) => setSimples({ ...simples, valor: e.target.value })} placeholder="0,00" /></div>
            <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="caixa-data">Data</Label><Input id="caixa-data" type="date" value={simples.data} onChange={(e) => setSimples({ ...simples, data: e.target.value })} /></div><div><Label htmlFor="caixa-hora">Horário</Label><Input id="caixa-hora" type="time" value={simples.hora} onChange={(e) => setSimples({ ...simples, hora: e.target.value })} /></div></div>
            <div><Label htmlFor="caixa-obs">Observação</Label><Textarea id="caixa-obs" value={simples.observacao} onChange={(e) => setSimples({ ...simples, observacao: e.target.value })} placeholder="Opcional" /></div>
          </div>}
          <DialogFooter><Button variant="outline" disabled={salvando} onClick={() => setSimples(null)}>Cancelar</Button><Button disabled={salvando} onClick={() => void salvarMovimentoSimples()}>{salvando ? "Salvando..." : "Confirmar movimentação"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!acerto} onOpenChange={(open) => !salvando && setAcerto(open ? acerto : null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{acerto?.tipo === "pago_deve" ? "Receber troco" : "Pagar reembolso"}</DialogTitle><DialogDescription>{acerto?.tipo === "pago_deve" ? "O dinheiro entra no Caixa de Viagens e a dívida do funcionário diminui na mesma operação." : "O dinheiro sai do Caixa de Viagens e o valor a receber do funcionário diminui."}</DialogDescription></DialogHeader>
          {acerto && <div className="grid gap-3">
            <div><Label>Funcionário</Label><Select value={acerto.colaborador} onValueChange={(nome) => { const s = pendentesAcerto.find((x) => x.colaborador === nome); setAcerto({ ...acerto, colaborador: nome, valor: String(s ? acerto.tipo === "pago_deve" ? s.deve : s.receber : "") }); }}><SelectTrigger><SelectValue placeholder="Escolha quem tem pendência" /></SelectTrigger><SelectContent>{pendentesAcerto.map((s) => <SelectItem key={s.colaborador} value={s.colaborador}>{s.colaborador} · {formatarMoeda(acerto.tipo === "pago_deve" ? s.deve : s.receber)}</SelectItem>)}</SelectContent></Select>{pendentesAcerto.length === 0 && <p className="mt-1 text-xs text-muted-foreground">Nenhum funcionário tem esse tipo de pendência.</p>}</div>
            <div><Label htmlFor="acerto-valor">Valor do acerto (R$)</Label><Input id="acerto-valor" inputMode="decimal" value={acerto.valor} onChange={(e) => setAcerto({ ...acerto, valor: e.target.value })} /><p className="mt-1 text-xs text-muted-foreground">Pendência atual: {formatarMoeda(valorPendencia)}. Você pode acertar uma parte.</p></div>
            <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="acerto-data">Data</Label><Input id="acerto-data" type="date" value={acerto.data} onChange={(e) => setAcerto({ ...acerto, data: e.target.value })} /></div><div><Label htmlFor="acerto-hora">Horário</Label><Input id="acerto-hora" type="time" value={acerto.hora} onChange={(e) => setAcerto({ ...acerto, hora: e.target.value })} /></div></div>
            <div><Label htmlFor="acerto-viagem">Viagem / cliente</Label><Input id="acerto-viagem" value={acerto.viagem} onChange={(e) => setAcerto({ ...acerto, viagem: e.target.value })} placeholder="Opcional" /></div>
            <div><Label htmlFor="acerto-motivo">Motivo / observação</Label><Textarea id="acerto-motivo" value={acerto.motivo} onChange={(e) => setAcerto({ ...acerto, motivo: e.target.value })} /></div>
          </div>}
          <DialogFooter><Button variant="outline" disabled={salvando} onClick={() => setAcerto(null)}>Cancelar</Button><Button disabled={salvando || !acerto?.colaborador} onClick={() => void salvarAcerto()}>{salvando ? "Salvando..." : acerto?.tipo === "pago_deve" ? "Confirmar recebimento" : "Confirmar pagamento"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editando} onOpenChange={(open) => !salvando && !open && setEditando(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Editar lançamento do Caixa</DialogTitle><DialogDescription>O tipo e o funcionário são preservados. Acertos vinculados são atualizados junto com o Caixa.</DialogDescription></DialogHeader>
          {editando && <div className="grid gap-3">
            <p className="text-sm">{TIPOS_CAIXA[editando.tipo]}{editando.colaborador ? ` · ${editando.colaborador}` : ""}</p>
            <div><Label htmlFor="editar-caixa-valor">Valor (R$)</Label><Input id="editar-caixa-valor" inputMode="decimal" value={valorEdicao} onChange={(e) => setValorEdicao(e.target.value)} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="editar-caixa-data">Data</Label><Input id="editar-caixa-data" type="date" value={editando.data} onChange={(e) => setEditando({ ...editando, data: e.target.value })} /></div>
              <div><Label htmlFor="editar-caixa-hora">Horário</Label><Input id="editar-caixa-hora" type="time" value={editando.hora} onChange={(e) => setEditando({ ...editando, hora: e.target.value })} /></div>
            </div>
            <div><Label htmlFor="editar-caixa-viagem">Viagem / cliente</Label><Input id="editar-caixa-viagem" value={editando.viagem} onChange={(e) => setEditando({ ...editando, viagem: e.target.value })} /></div>
            <div><Label htmlFor="editar-caixa-descricao">Descrição</Label><Input id="editar-caixa-descricao" value={editando.descricao} onChange={(e) => setEditando({ ...editando, descricao: e.target.value })} /></div>
            <div><Label htmlFor="editar-caixa-obs">Motivo / observação</Label><Textarea id="editar-caixa-obs" value={editando.observacao} onChange={(e) => setEditando({ ...editando, observacao: e.target.value })} /></div>
          </div>}
          <DialogFooter><Button variant="outline" disabled={salvando} onClick={() => setEditando(null)}>Cancelar</Button><Button disabled={salvando} onClick={() => void salvarEdicao()}>{salvando ? "Salvando..." : "Salvar alterações"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <DiariaSheet grupo={grupoEdicao} open={despachoAberto} onOpenChange={setDespachoAberto} caixaPadrao />
    </div>
  );
}

function Cartao({ titulo, valor, sub, destaque }: { titulo: string; valor: string; sub: string; destaque?: "positivo" | "negativo" }) {
  return <div className="rounded-lg border bg-card p-4"><p className="text-xs uppercase tracking-wide text-muted-foreground">{titulo}</p><p className={`mt-1 text-2xl font-semibold ${destaque === "positivo" ? "text-positivo" : destaque === "negativo" ? "text-negativo" : ""}`}>{valor}</p><p className="mt-1 text-xs text-muted-foreground">{sub}</p></div>;
}
