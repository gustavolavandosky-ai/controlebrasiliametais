CREATE TABLE public.caixa_movimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  tipo text NOT NULL CHECK (tipo IN ('suprimento','devolucao_principal','despesa_viagem','recebimento_troco','pagamento_reembolso')),
  data date NOT NULL DEFAULT CURRENT_DATE,
  hora text NOT NULL DEFAULT to_char(now(), 'HH24:MI'),
  valor numeric NOT NULL CHECK (valor > 0),
  valor_despesa numeric NOT NULL DEFAULT 0 CHECK (valor_despesa >= 0),
  valor_troco numeric NOT NULL DEFAULT 0 CHECK (valor_troco >= 0),
  colaborador text NOT NULL DEFAULT '',
  viagem text NOT NULL DEFAULT '',
  descricao text NOT NULL DEFAULT '',
  observacao text NOT NULL DEFAULT '',
  diaria_grupo_id uuid,
  troco_lancamento_id uuid REFERENCES public.troco_lancamentos(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (tipo <> 'despesa_viagem' OR valor = valor_despesa + valor_troco)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.caixa_movimentos TO authenticated;
GRANT ALL ON public.caixa_movimentos TO service_role;
ALTER TABLE public.caixa_movimentos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ver caixa_movimentos" ON public.caixa_movimentos FOR SELECT TO authenticated USING (public.pode_ver(user_id));
CREATE POLICY "inserir caixa_movimentos" ON public.caixa_movimentos FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY "editar caixa_movimentos" ON public.caixa_movimentos FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY "excluir caixa_movimentos" ON public.caixa_movimentos FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);

CREATE UNIQUE INDEX caixa_movimentos_diaria_grupo_idx ON public.caixa_movimentos (user_id, diaria_grupo_id) WHERE diaria_grupo_id IS NOT NULL;
CREATE INDEX caixa_movimentos_troco_idx ON public.caixa_movimentos (troco_lancamento_id);
CREATE INDEX caixa_movimentos_lista_idx ON public.caixa_movimentos (user_id, data DESC, created_at DESC);
CREATE TRIGGER caixa_movimentos_updated BEFORE UPDATE ON public.caixa_movimentos FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.troco_lancamentos
  ADD COLUMN caixa_movimento_id uuid REFERENCES public.caixa_movimentos(id) ON DELETE SET NULL,
  ADD COLUMN diaria_grupo_id uuid;
CREATE INDEX troco_lancamentos_caixa_idx ON public.troco_lancamentos (caixa_movimento_id);
CREATE INDEX troco_lancamentos_diaria_grupo_idx ON public.troco_lancamentos (diaria_grupo_id);

CREATE FUNCTION public.caixa_totais()
RETURNS TABLE (
  saldo numeric,
  gasto_hoje numeric,
  gasto_mes numeric,
  suprimentos_hoje numeric,
  devolucoes_hoje numeric
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    coalesce(sum(CASE WHEN tipo IN ('suprimento','recebimento_troco') THEN valor ELSE -valor END), 0),
    coalesce(sum(CASE WHEN tipo = 'despesa_viagem' AND data = CURRENT_DATE THEN valor_despesa ELSE 0 END), 0),
    coalesce(sum(CASE WHEN tipo = 'despesa_viagem' AND date_trunc('month', data) = date_trunc('month', CURRENT_DATE) THEN valor_despesa ELSE 0 END), 0),
    coalesce(sum(CASE WHEN tipo = 'suprimento' AND data = CURRENT_DATE THEN valor ELSE 0 END), 0),
    coalesce(sum(CASE WHEN tipo = 'devolucao_principal' AND data = CURRENT_DATE THEN valor ELSE 0 END), 0)
  FROM public.caixa_movimentos
  WHERE public.pode_ver(user_id);
$$;
REVOKE ALL ON FUNCTION public.caixa_totais() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_totais() TO authenticated, service_role;

CREATE FUNCTION public.caixa_salvar_diarias(
  _linhas jsonb,
  _substituir_ids uuid[],
  _grupo_id uuid,
  _pagar_caixa boolean
)
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _valor_despesa numeric := 0;
  _valor_troco numeric := 0;
  _nomes text := '';
  _data date;
  _destino text := '';
  _tipo text := 'Diária';
  _movimento_id uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  IF _linhas IS NULL OR jsonb_typeof(_linhas) <> 'array' OR jsonb_array_length(_linhas) = 0 THEN
    RAISE EXCEPTION 'Escolha ao menos um colaborador.';
  END IF;

  SELECT
    coalesce(sum(x.valor), 0),
    coalesce(sum(coalesce(x.troco, 0)), 0),
    string_agg(x.colaborador, ', ' ORDER BY x.colaborador),
    min(x.data),
    coalesce(max(x.destino), ''),
    coalesce(max(x.tipo), 'Diária')
  INTO _valor_despesa, _valor_troco, _nomes, _data, _destino, _tipo
  FROM jsonb_to_recordset(_linhas) AS x(
    data date, colaborador text, tipo text, valor numeric, destino text, troco numeric
  );

  IF _pagar_caixa AND (_valor_despesa <= 0 OR _valor_troco < 0) THEN
    RAISE EXCEPTION 'Informe valores válidos para a despesa e o troco.';
  END IF;
  IF _pagar_caixa AND EXISTS (
    SELECT 1 FROM jsonb_to_recordset(_linhas) AS x(situacao text, troco numeric)
    WHERE x.situacao <> 'pago' OR coalesce(x.troco, 0) < 0
  ) THEN
    RAISE EXCEPTION 'Somente diárias pagas e trocos válidos podem sair do caixa.';
  END IF;

  DELETE FROM public.troco_lancamentos
  WHERE user_id = _uid AND diaria_grupo_id IN (
    SELECT grupo_id FROM public.diarias WHERE user_id = _uid AND id = ANY(_substituir_ids) AND grupo_id IS NOT NULL
  );
  DELETE FROM public.caixa_movimentos
  WHERE user_id = _uid AND diaria_grupo_id IN (
    SELECT grupo_id FROM public.diarias WHERE user_id = _uid AND id = ANY(_substituir_ids) AND grupo_id IS NOT NULL
  );
  DELETE FROM public.diarias WHERE user_id = _uid AND id = ANY(_substituir_ids);

  INSERT INTO public.diarias (
    user_id, data, colaborador, equipe, tipo, valor, destino, veiculo_id,
    situacao, troco, observacao, grupo_id
  )
  SELECT
    _uid, x.data, x.colaborador, nullif(x.equipe, ''), x.tipo, x.valor, x.destino,
    x.veiculo_id, x.situacao, x.troco, coalesce(x.observacao, ''), _grupo_id
  FROM jsonb_to_recordset(_linhas) AS x(
    data date, colaborador text, equipe text, tipo text, valor numeric, destino text,
    veiculo_id uuid, situacao text, troco numeric, observacao text
  );

  IF _pagar_caixa THEN
    INSERT INTO public.caixa_movimentos (
      user_id, tipo, data, valor, valor_despesa, valor_troco, colaborador,
      viagem, descricao, observacao, diaria_grupo_id
    ) VALUES (
      _uid, 'despesa_viagem', _data, _valor_despesa + _valor_troco,
      _valor_despesa, _valor_troco, _nomes, _destino,
      _tipo || ' · ' || _nomes,
      CASE WHEN _valor_troco > 0 THEN 'Valor entregue inclui troco a devolver.' ELSE 'Valor exato da despesa; sem troco a devolver.' END,
      _grupo_id
    ) RETURNING id INTO _movimento_id;

    INSERT INTO public.troco_lancamentos (
      user_id, colaborador, tipo, valor, data, motivo, viagem,
      caixa_movimento_id, diaria_grupo_id
    )
    SELECT
      _uid, x.colaborador, 'deve', x.troco, x.data,
      'Troco entregue a mais na diária: ' || x.tipo, x.destino,
      _movimento_id, _grupo_id
    FROM jsonb_to_recordset(_linhas) AS x(
      data date, colaborador text, tipo text, destino text, troco numeric
    )
    WHERE coalesce(x.troco, 0) > 0;
  END IF;

  RETURN _grupo_id;
END;
$$;
REVOKE ALL ON FUNCTION public.caixa_salvar_diarias(jsonb, uuid[], uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_salvar_diarias(jsonb, uuid[], uuid, boolean) TO authenticated, service_role;

CREATE FUNCTION public.caixa_excluir_diarias(_ids uuid[])
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  DELETE FROM public.troco_lancamentos
  WHERE user_id = _uid AND diaria_grupo_id IN (
    SELECT grupo_id FROM public.diarias WHERE user_id = _uid AND id = ANY(_ids) AND grupo_id IS NOT NULL
  );
  DELETE FROM public.caixa_movimentos
  WHERE user_id = _uid AND diaria_grupo_id IN (
    SELECT grupo_id FROM public.diarias WHERE user_id = _uid AND id = ANY(_ids) AND grupo_id IS NOT NULL
  );
  DELETE FROM public.diarias WHERE user_id = _uid AND id = ANY(_ids);
END;
$$;
REVOKE ALL ON FUNCTION public.caixa_excluir_diarias(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_excluir_diarias(uuid[]) TO authenticated, service_role;

CREATE FUNCTION public.caixa_registrar_acerto(
  _colaborador text,
  _tipo text,
  _valor numeric,
  _data date,
  _hora text,
  _viagem text,
  _motivo text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _pendente numeric := 0;
  _troco_id uuid;
  _movimento_id uuid;
  _tipo_caixa text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  IF _tipo NOT IN ('pago_deve','pago_receber') THEN RAISE EXCEPTION 'Tipo de acerto inválido.'; END IF;
  IF _valor IS NULL OR _valor <= 0 THEN RAISE EXCEPTION 'Informe um valor maior que zero.'; END IF;
  IF _colaborador IS NULL OR btrim(_colaborador) = '' THEN RAISE EXCEPTION 'Escolha o funcionário.'; END IF;

  SELECT coalesce(sum(CASE
    WHEN _tipo = 'pago_deve' AND tipo = 'deve' THEN valor
    WHEN _tipo = 'pago_deve' AND tipo = 'pago_deve' THEN -valor
    WHEN _tipo = 'pago_receber' AND tipo = 'receber' THEN valor
    WHEN _tipo = 'pago_receber' AND tipo = 'pago_receber' THEN -valor
    ELSE 0 END), 0)
  INTO _pendente
  FROM public.troco_lancamentos
  WHERE public.pode_ver(user_id) AND upper(btrim(colaborador)) = upper(btrim(_colaborador));

  IF _pendente <= 0 THEN RAISE EXCEPTION 'Esse funcionário não tem pendência desse tipo.'; END IF;
  IF _valor > _pendente + 0.0001 THEN
    RAISE EXCEPTION 'O valor maior que a pendência atual de R$ %.', to_char(_pendente, 'FM999G999G990D00');
  END IF;

  INSERT INTO public.troco_lancamentos (user_id, colaborador, tipo, valor, data, motivo, viagem)
  VALUES (_uid, btrim(_colaborador), _tipo, _valor, _data, coalesce(_motivo, ''), coalesce(_viagem, ''))
  RETURNING id INTO _troco_id;

  _tipo_caixa := CASE WHEN _tipo = 'pago_deve' THEN 'recebimento_troco' ELSE 'pagamento_reembolso' END;
  INSERT INTO public.caixa_movimentos (
    user_id, tipo, data, hora, valor, colaborador, viagem, descricao, observacao, troco_lancamento_id
  ) VALUES (
    _uid, _tipo_caixa, _data, _hora, _valor, btrim(_colaborador), coalesce(_viagem, ''),
    CASE WHEN _tipo = 'pago_deve' THEN 'Troco recebido de ' || btrim(_colaborador) ELSE 'Reembolso pago a ' || btrim(_colaborador) END,
    coalesce(_motivo, ''), _troco_id
  ) RETURNING id INTO _movimento_id;

  UPDATE public.troco_lancamentos SET caixa_movimento_id = _movimento_id WHERE id = _troco_id AND user_id = _uid;
  RETURN _movimento_id;
END;
$$;
REVOKE ALL ON FUNCTION public.caixa_registrar_acerto(text, text, numeric, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_registrar_acerto(text, text, numeric, date, text, text, text) TO authenticated, service_role;

COMMENT ON TABLE public.caixa_movimentos IS 'Caixa operacional de viagens; não representa o caixa principal da empresa.';
COMMENT ON COLUMN public.caixa_movimentos.valor IS 'Dinheiro que efetivamente entrou ou saiu do Caixa de Viagens.';
COMMENT ON COLUMN public.caixa_movimentos.valor_despesa IS 'Parte consumida pela diária ou alimentação, sem devolução.';
COMMENT ON COLUMN public.caixa_movimentos.valor_troco IS 'Parte entregue a mais que o colaborador deve devolver.';
COMMENT ON COLUMN public.troco_lancamentos.caixa_movimento_id IS 'Vínculo do acerto ou troco automático com o Caixa de Viagens.';