ALTER TABLE public.colaboradores
  ADD COLUMN IF NOT EXISTS funcao text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS telefone text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS documento text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS observacao text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ativo boolean NOT NULL DEFAULT true;
ALTER TABLE public.gastos
  ADD COLUMN IF NOT EXISTS colaborador_id uuid REFERENCES public.colaboradores(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reembolso_pendente boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS gastos_colaborador_idx ON public.gastos(colaborador_id);