CREATE OR REPLACE FUNCTION public.caixa_salvar_diarias(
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
    SELECT 1 FROM jsonb_to_recordset(_linhas) AS x(troco numeric)
    WHERE coalesce(x.troco, 0) < 0
  ) THEN
    RAISE EXCEPTION 'O troco não pode ser negativo.';
  END IF;

  -- Não remover um troco já recebido: a edição deve preservar os acertos.
  IF EXISTS (
    SELECT 1 FROM public.troco_lancamentos t
    WHERE t.user_id = _uid AND t.diaria_grupo_id IN (
      SELECT grupo_id FROM public.diarias WHERE user_id = _uid AND id = ANY(_substituir_ids)
    ) AND t.tipo = 'deve'
    GROUP BY upper(btrim(t.colaborador))
    HAVING coalesce((SELECT sum(CASE WHEN a.tipo = 'deve' THEN a.valor WHEN a.tipo = 'pago_deve' THEN -a.valor ELSE 0 END)
      FROM public.troco_lancamentos a WHERE a.user_id = _uid AND upper(btrim(a.colaborador)) = upper(btrim(t.colaborador))),0)
      - sum(t.valor) + CASE WHEN _pagar_caixa THEN coalesce((SELECT sum(coalesce(x.troco,0))
        FROM jsonb_to_recordset(_linhas) AS x(colaborador text, troco numeric)
        WHERE upper(btrim(x.colaborador)) = upper(btrim(t.colaborador))),0) ELSE 0 END < 0
  ) THEN RAISE EXCEPTION 'Este troco já teve baixa. Ajuste os recebimentos antes de reduzir ou retirar a diária do caixa.'; END IF;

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

CREATE OR REPLACE FUNCTION public.caixa_importar_diarias(_linhas jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE _linha jsonb; _quantidade integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  IF _linhas IS NULL OR jsonb_typeof(_linhas) <> 'array' OR jsonb_array_length(_linhas) = 0 THEN
    RAISE EXCEPTION 'Nenhuma diária para importar.';
  END IF;
  FOR _linha IN SELECT value FROM jsonb_array_elements(_linhas) LOOP
    PERFORM public.caixa_salvar_diarias(jsonb_build_array(_linha), '{}'::uuid[], gen_random_uuid(), coalesce((_linha->>'pagar_caixa')::boolean, false));
    _quantidade := _quantidade + 1;
  END LOOP;
  RETURN _quantidade;
END; $$;
COMMENT ON FUNCTION public.caixa_importar_diarias(jsonb) IS 'Importa diárias; a retirada do caixa é opcional em qualquer data.';

CREATE FUNCTION public.caixa_editar_movimento(_id uuid, _valor numeric, _data date, _hora text, _viagem text, _descricao text, _observacao text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _m public.caixa_movimentos%ROWTYPE; _saldo numeric;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  SELECT * INTO _m FROM public.caixa_movimentos WHERE id = _id AND user_id = _uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lançamento não encontrado ou sem permissão para editar.'; END IF;
  IF _valor IS NULL OR _valor <= 0 OR _data IS NULL OR _hora IS NULL OR _hora !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'Informe valor positivo, data e horário válidos.';
  END IF;
  IF _m.diaria_grupo_id IS NOT NULL AND (_valor <> _m.valor OR _data <> _m.data OR coalesce(_viagem,'') <> _m.viagem) THEN
    RAISE EXCEPTION 'Edite o valor, a data e o cliente no lançamento de diárias vinculado.';
  END IF;
  IF _m.troco_lancamento_id IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.troco_lancamentos WHERE id = _m.troco_lancamento_id AND user_id = _uid
      AND caixa_movimento_id = _m.id AND tipo = CASE WHEN _m.tipo = 'recebimento_troco' THEN 'pago_deve' ELSE 'pago_receber' END) THEN
      RAISE EXCEPTION 'Acerto vinculado não encontrado. Atualize a tela antes de editar.';
    END IF;
    SELECT coalesce(sum(CASE
      WHEN _m.tipo = 'recebimento_troco' AND tipo = 'deve' THEN valor
      WHEN _m.tipo = 'recebimento_troco' AND tipo = 'pago_deve' THEN -valor
      WHEN _m.tipo = 'pagamento_reembolso' AND tipo = 'receber' THEN valor
      WHEN _m.tipo = 'pagamento_reembolso' AND tipo = 'pago_receber' THEN -valor ELSE 0 END),0) + _m.valor
    INTO _saldo FROM public.troco_lancamentos
    WHERE public.pode_ver(user_id) AND upper(btrim(colaborador)) = upper(btrim(_m.colaborador));
    IF _valor > _saldo + 0.0001 THEN RAISE EXCEPTION 'O valor não pode superar a pendência disponível.'; END IF;
    UPDATE public.troco_lancamentos SET valor = _valor, data = _data, viagem = coalesce(_viagem,''), motivo = coalesce(_observacao,'')
    WHERE id = _m.troco_lancamento_id AND user_id = _uid;
  ELSIF _m.tipo IN ('recebimento_troco','pagamento_reembolso') THEN
    RAISE EXCEPTION 'Este acerto perdeu o vínculo com Trocos. Não é seguro alterar o valor.';
  END IF;
  UPDATE public.caixa_movimentos SET valor = _valor, data = _data, hora = _hora, viagem = coalesce(_viagem,''),
    descricao = coalesce(_descricao,''), observacao = coalesce(_observacao,'') WHERE id = _id AND user_id = _uid;
END; $$;
REVOKE ALL ON FUNCTION public.caixa_editar_movimento(uuid,numeric,date,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_editar_movimento(uuid,numeric,date,text,text,text,text) TO authenticated, service_role;
