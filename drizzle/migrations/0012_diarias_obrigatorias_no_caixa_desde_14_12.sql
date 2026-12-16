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

  IF NOT _pagar_caixa AND EXISTS (
    SELECT 1 FROM jsonb_to_recordset(_linhas) AS x(data date) WHERE x.data >= DATE '2026-12-14'
  ) THEN
    RAISE EXCEPTION 'Diárias desde 14/12/2026 devem ser retiradas do Caixa de Viagens.';
  END IF;
  IF _pagar_caixa AND (_valor_despesa <= 0 OR _valor_troco < 0) THEN
    RAISE EXCEPTION 'Informe valores válidos para a despesa e o troco.';
  END IF;
  IF _pagar_caixa AND EXISTS (
    SELECT 1 FROM jsonb_to_recordset(_linhas) AS x(troco numeric)
    WHERE coalesce(x.troco, 0) < 0
  ) THEN
    RAISE EXCEPTION 'O troco não pode ser negativo.';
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

UPDATE public.diarias
SET grupo_id = id
WHERE grupo_id IS NULL AND data >= DATE '2026-12-14';

WITH grupos AS (
  SELECT
    d.user_id,
    d.grupo_id,
    min(d.data) AS data,
    sum(d.valor) AS despesa,
    sum(coalesce(d.troco, 0)) AS troco,
    string_agg(d.colaborador, ', ' ORDER BY d.colaborador) AS nomes,
    coalesce(max(d.destino), '') AS destino,
    coalesce(max(d.tipo), 'Diária') AS tipo
  FROM public.diarias d
  WHERE d.data >= DATE '2026-12-14'
    AND d.grupo_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.caixa_movimentos m
      WHERE m.user_id = d.user_id AND m.diaria_grupo_id = d.grupo_id
    )
  GROUP BY d.user_id, d.grupo_id
  HAVING sum(d.valor) + sum(coalesce(d.troco, 0)) > 0
)
INSERT INTO public.caixa_movimentos (
  user_id, tipo, data, hora, valor, valor_despesa, valor_troco,
  colaborador, viagem, descricao, observacao, diaria_grupo_id
)
SELECT
  g.user_id, 'despesa_viagem', g.data, '12:00', g.despesa + g.troco,
  g.despesa, g.troco, g.nomes, g.destino, g.tipo || ' · ' || g.nomes,
  'Movimento criado a partir da diária já lançada desde 14/12/2026.', g.grupo_id
FROM grupos g;

INSERT INTO public.troco_lancamentos (
  user_id, colaborador, tipo, valor, data, motivo, viagem,
  caixa_movimento_id, diaria_grupo_id
)
SELECT
  d.user_id, d.colaborador, 'deve', d.troco, d.data,
  'Troco entregue a mais na diária: ' || d.tipo, d.destino,
  m.id, d.grupo_id
FROM public.diarias d
JOIN public.caixa_movimentos m
  ON m.user_id = d.user_id AND m.diaria_grupo_id = d.grupo_id
WHERE d.data >= DATE '2026-12-14'
  AND coalesce(d.troco, 0) > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.troco_lancamentos t
    WHERE t.user_id = d.user_id AND t.diaria_grupo_id = d.grupo_id
      AND t.colaborador = d.colaborador AND t.tipo = 'deve'
  );

CREATE FUNCTION public.caixa_importar_diarias(_linhas jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _linha jsonb;
  _quantidade integer := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre novamente.'; END IF;
  IF _linhas IS NULL OR jsonb_typeof(_linhas) <> 'array' OR jsonb_array_length(_linhas) = 0 THEN
    RAISE EXCEPTION 'Nenhuma diária para importar.';
  END IF;
  FOR _linha IN SELECT value FROM jsonb_array_elements(_linhas)
  LOOP
    PERFORM public.caixa_salvar_diarias(
      jsonb_build_array(_linha), '{}'::uuid[], gen_random_uuid(),
      (_linha->>'data')::date >= DATE '2026-12-14'
    );
    _quantidade := _quantidade + 1;
  END LOOP;
  RETURN _quantidade;
END;
$$;
REVOKE ALL ON FUNCTION public.caixa_importar_diarias(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caixa_importar_diarias(jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION public.caixa_importar_diarias(jsonb) IS 'Importa diárias em uma transação; desde 14/12/2026 cada linha também movimenta o Caixa de Viagens.';