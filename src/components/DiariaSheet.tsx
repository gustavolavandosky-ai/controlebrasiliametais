import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  formatarMoeda,
  useDiarias,
  type Diaria,
  type Situacao,
} from "@/lib/diarias-store";
import { toast } from "sonner";
import { useAbastecimento } from "@/lib/abastecimento-store";
import { diariaUsaCaixa, INICIO_CAIXA_OBRIGATORIO, trocoPorValorEntregue } from "@/lib/caixa";

interface Props {
  grupo: Diaria[] | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  caixaPadrao?: boolean;
}

const SEM_EQUIPE = "__sem";

export function DiariaSheet({ grupo, open, onOpenChange, caixaPadrao = false }: Props) {
  const { colaboradores, tipos, destinos, equipes, salvarGrupo } = useDiarias();
  const { veiculos } = useAbastecimento();
  const base = grupo?.[0] ?? null;

  const [data, setData] = useState(new Date().toISOString().slice(0, 10));
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [equipe, setEquipe] = useState(SEM_EQUIPE);
  const [tipo, setTipo] = useState("");
  const [valor, setValor] = useState("");
  const [destino, setDestino] = useState("");
  const [veiculoId, setVeiculoId] = useState("");
  const [situacao, setSituacao] = useState<Situacao>("pago");
  const [troco, setTroco] = useState("");
  const [valorEntregue, setValorEntregue] = useState("");
  const [pagarCaixa, setPagarCaixa] = useState(caixaPadrao);
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);

  const grupoId = base?.grupoId ?? null;
  const caixaGrupoQuery = useQuery({
    queryKey: ["caixa_diaria_grupo", grupoId],
    enabled: open && !!grupoId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("caixa_movimentos")
        .select("id")
        .eq("diaria_grupo_id", grupoId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    if (!open) return;
    if (base && grupo) {
      setData(base.data);
      setSelecionados(grupo.map((g) => g.colaborador));
      setEquipe(base.equipe || SEM_EQUIPE);
      setTipo(base.tipo);
      setValor(String(base.valor));
      setDestino(base.destino);
      setVeiculoId(base.veiculoId ?? "");
      setSituacao(base.situacao);
      setTroco(base.troco === null ? "" : String(base.troco));
      setValorEntregue(String(base.valor + (base.troco ?? 0)));
      setPagarCaixa(base.data >= INICIO_CAIXA_OBRIGATORIO);
      setObservacao(base.observacao);
    } else {
      setData(new Date().toISOString().slice(0, 10));
      setSelecionados([]);
      setEquipe(SEM_EQUIPE);
      setTipo("");
      setValor("");
      setDestino("");
      setVeiculoId("");
      setSituacao("pago");
      setTroco("");
      setValorEntregue("");
      setPagarCaixa(caixaPadrao);
      setObservacao("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, grupo]);

  const alternarColaborador = (nome: string) => {
    setSelecionados((atual) => {
      if (atual.includes(nome)) return atual.filter((n) => n !== nome);
      const c = colaboradores.find((x) => x.nome === nome);
      if (c?.equipe && atual.length === 0) setEquipe(c.equipe);
      return [...atual, nome];
    });
  };

  const escolherTipo = (nome: string) => {
    setTipo(nome);
    const t = tipos.find((x) => x.nome === nome);
    if (t && !valor) setValor(String(t.valorPadrao));
  };

  useEffect(() => {
    if (open && caixaGrupoQuery.data) setPagarCaixa(true);
  }, [open, caixaGrupoQuery.data]);

  const valorNumero = parseFloat(valor.replace(",", ".")) || 0;
  const trocoNumero = parseFloat(troco.replace(",", ".")) || 0;
  const entregueNumero = parseFloat(valorEntregue.replace(",", ".")) || 0;
  const totalGrupo = valorNumero * selecionados.length;
  const totalTroco = trocoNumero * selecionados.length;
  const totalEntregue = totalGrupo + totalTroco;
  const caixaObrigatorio = diariaUsaCaixa(data);
  const caixaMarcado = caixaObrigatorio || pagarCaixa;

  const mudarValor = (texto: string) => {
    setValor(texto);
    if (!valorEntregue) return;
    const v = parseFloat(texto.replace(",", ".")) || 0;
    setTroco(String(trocoPorValorEntregue(v, entregueNumero)));
  };

  const mudarValorEntregue = (texto: string) => {
    setValorEntregue(texto);
    const entregue = parseFloat(texto.replace(",", "."));
    if (!isFinite(entregue)) { setTroco(""); return; }
    setTroco(String(trocoPorValorEntregue(valorNumero, entregue)));
  };

  const mudarTroco = (texto: string) => {
    setTroco(texto);
    if (!caixaMarcado) return;
    const t = parseFloat(texto.replace(",", ".")) || 0;
    setValorEntregue(String(Math.round((valorNumero + t) * 100) / 100));
  };

  const salvar = async () => {
    if (salvando) return;
    if (selecionados.length === 0) {
      toast.error("Escolha ao menos um colaborador");
      return;
    }
    const v = parseFloat(valor.replace(",", "."));
    if (!isFinite(v) || v < 0) {
      toast.error("Valor inválido");
      return;
    }
    const t = troco.trim() === "" ? null : parseFloat(troco.replace(",", "."));
    if (t !== null && (!isFinite(t) || t < 0)) {
      toast.error("Troco inválido");
      return;
    }
    if (caixaMarcado) {
      if (!isFinite(entregueNumero) || entregueNumero <= 0 || entregueNumero < v) {
        toast.error("O valor entregue deve ser igual ou maior que a despesa");
        return;
      }
      if (Math.abs(entregueNumero - v - (t ?? 0)) > 0.001) {
        toast.error("O valor entregue deve ser a despesa mais o troco");
        return;
      }
    }
    const linhas = selecionados.map((nome) => ({
      data,
      colaborador: nome,
      equipe: equipe === SEM_EQUIPE ? "" : equipe,
      tipo,
      valor: v,
      destino,
      veiculoId: veiculoId || null,
      situacao,
      troco: t !== null && isFinite(t) ? t : null,
      observacao,
    }));
    setSalvando(true);
    try {
      await salvarGrupo(linhas, grupo ? grupo.map((g) => g.id) : [], {
        pagar: caixaMarcado,
        grupoEraDoCaixa: !!caixaGrupoQuery.data,
      });
      toast.success(
        caixaMarcado
          ? `${grupo ? "Lançamento atualizado" : "Lançamento registrado"}: ${formatarMoeda(totalEntregue)} retirados do caixa`
          : grupo ? "Lançamento atualizado" : "Lançamento registrado",
      );
      onOpenChange(false);
    } catch (err) {
      toast.error("Erro ao salvar: " + (err as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{grupo ? "Editar lançamento" : "Novo lançamento"}</SheetTitle>
          <SheetDescription>
            Lance a equipe inteira de uma vez: cada colaborador recebe o mesmo valor.
          </SheetDescription>
        </SheetHeader>

        <div className="mt-6 grid gap-4 px-4 pb-8">
          <div className="grid gap-2">
            <Label htmlFor="diaria-data">Data</Label>
            <Input
              id="diaria-data"
              type="date"
              value={data}
              onChange={(e) => setData(e.target.value)}
            />
          </div>

          <div className="grid gap-2">
            <Label>Colaboradores da equipe ({selecionados.length})</Label>
            <div className="max-h-56 overflow-y-auto rounded-md border p-2">
              {colaboradores.map((c) => (
                <label
                  key={c.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-sm hover:bg-accent"
                >
                  <Checkbox
                    checked={selecionados.includes(c.nome)}
                    onCheckedChange={() => alternarColaborador(c.nome)}
                  />
                  <span className="flex-1">{c.nome}</span>
                  {c.equipe && (
                    <span className="text-xs text-muted-foreground">{c.equipe}</span>
                  )}
                </label>
              ))}
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="diaria-equipe">Equipe</Label>
            <Select value={equipe} onValueChange={setEquipe}>
              <SelectTrigger id="diaria-equipe">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SEM_EQUIPE}>Sem equipe</SelectItem>
                {equipes.map((e) => (
                  <SelectItem key={e} value={e}>
                    {e}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="diaria-tipo">Tipo de diária</Label>
            <Select value={tipo} onValueChange={escolherTipo}>
              <SelectTrigger id="diaria-tipo">
                <SelectValue placeholder="Escolha" />
              </SelectTrigger>
              <SelectContent>
                {tipos.map((t) => (
                  <SelectItem key={t.id} value={t.nome}>
                    {t.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="diaria-valor">Valor (R$)</Label>
              <Input
                id="diaria-valor"
                inputMode="decimal"
                value={valor}
                onChange={(e) => mudarValor(e.target.value)}
                placeholder="0,00"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="diaria-troco">Troco (R$)</Label>
              <Input
                id="diaria-troco"
                inputMode="decimal"
                value={troco}
                onChange={(e) => mudarTroco(e.target.value)}
                placeholder="opcional"
              />
            </div>
          </div>

          <p className="rounded-md bg-muted px-3 py-2 text-sm">
            Total do lançamento:{" "}
            <span className="font-semibold">{formatarMoeda(totalGrupo)}</span>{" "}
            <span className="text-muted-foreground">
              ({selecionados.length} × {formatarMoeda(valorNumero)})
            </span>
          </p>

          <div className="grid gap-2">
            <Label htmlFor="diaria-destino">Destino / cliente</Label>
            <Select value={destino} onValueChange={setDestino}>
              <SelectTrigger id="diaria-destino">
                <SelectValue placeholder="Escolha" />
              </SelectTrigger>
              <SelectContent>
                {destinos.map((d) => (
                  <SelectItem key={d.id} value={d.nome}>
                    {d.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="diaria-veiculo">Caminhão da viagem</Label>
            <Select value={veiculoId || SEM_EQUIPE} onValueChange={(v) => setVeiculoId(v === SEM_EQUIPE ? "" : v)}>
              <SelectTrigger id="diaria-veiculo">
                <SelectValue placeholder="Opcional" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SEM_EQUIPE}>Não informado</SelectItem>
                {veiculos.map((v) => (
                  <SelectItem key={v.id} value={v.id}>{v.placa} · {v.modelo}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="diaria-situacao">Situação</Label>
            <Select value={situacao} onValueChange={(v) => { setSituacao(v as Situacao); if (v === "pendente" && !caixaObrigatorio) setPagarCaixa(false); }}>
              <SelectTrigger id="diaria-situacao">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pago">Pago</SelectItem>
                <SelectItem value="pendente">Pendente</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-3 rounded-md border border-primary/40 bg-card p-3">
            <div className="flex items-start gap-2">
              <Checkbox
                id="diaria-caixa"
                checked={caixaMarcado}
                disabled={caixaObrigatorio}
                onCheckedChange={(checked) => {
                  setPagarCaixa(checked === true);
                  if (checked === true && !valorEntregue) setValorEntregue(valor);
                }}
              />
              <div className="grid gap-1">
                <Label htmlFor="diaria-caixa">Retirar do Caixa de Viagens</Label>
                <p className="text-xs text-muted-foreground">
                  {caixaObrigatorio
                    ? "Obrigatório para todas as diárias desde 14/12/2026."
                    : "Opcional somente para lançamentos anteriores a 14/12/2026."}
                </p>
              </div>
            </div>
            {caixaMarcado && <>
              <div className="grid gap-2">
                <Label htmlFor="diaria-entregue">Valor entregue por pessoa (R$)</Label>
                <Input
                  id="diaria-entregue"
                  inputMode="decimal"
                  value={valorEntregue}
                  onChange={(e) => mudarValorEntregue(e.target.value)}
                  placeholder="Ex.: 50,00"
                />
              </div>
              <div className="rounded-md bg-muted px-3 py-2 text-sm">
                <p>Despesa: <strong>{formatarMoeda(totalGrupo)}</strong> · Troco a devolver: <strong>{formatarMoeda(totalTroco)}</strong></p>
                <p className="mt-1 text-primary">Saída total do caixa: <strong>{formatarMoeda(totalEntregue)}</strong></p>
                <p className="mt-1 text-xs text-muted-foreground">O troco fica pendente em Trocos até você dar baixa no recebimento.</p>
              </div>
            </>}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="diaria-observacao">Observação</Label>
            <Textarea
              id="diaria-observacao"
              rows={3}
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              placeholder="Ex: adiantamento, motivo, responsável..."
            />
          </div>

          <Button className="mt-2 w-full" disabled={salvando || (!!grupo && caixaGrupoQuery.isLoading)} onClick={() => void salvar()}>
            {salvando ? "Salvando..." : "Salvar"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}