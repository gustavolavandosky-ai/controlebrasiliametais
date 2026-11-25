CREATE TABLE public.troco_lancamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  colaborador text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('deve','receber','pago_deve','pago_receber')),
  valor numeric NOT NULL CHECK (valor > 0),
  data date NOT NULL DEFAULT CURRENT_DATE,
  motivo text NOT NULL DEFAULT '',
  viagem text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.troco_lancamentos TO authenticated;
GRANT ALL ON public.troco_lancamentos TO service_role;
ALTER TABLE public.troco_lancamentos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ver troco_lancamentos" ON public.troco_lancamentos FOR SELECT TO authenticated USING (public.pode_ver(user_id));
CREATE POLICY "inserir troco_lancamentos" ON public.troco_lancamentos FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "editar troco_lancamentos" ON public.troco_lancamentos FOR UPDATE TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "excluir troco_lancamentos" ON public.troco_lancamentos FOR DELETE TO authenticated USING (auth.uid() = user_id);
CREATE INDEX troco_lancamentos_colab_idx ON public.troco_lancamentos (colaborador);
CREATE TRIGGER troco_lancamentos_updated BEFORE UPDATE ON public.troco_lancamentos FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
COMMENT ON TABLE public.troco_descontos IS 'DEPRECATED: substituída por troco_lancamentos (controle de trocos zerado)';