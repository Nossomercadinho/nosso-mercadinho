BEGIN;

CREATE TABLE IF NOT EXISTS public."lista_compras_itens" (
  id text PRIMARY KEY NOT NULL,
  loja_id bigint NOT NULL REFERENCES public.lojas(id) DEFERRABLE INITIALLY DEFERRED,
  produto text NOT NULL,
  produto_chave text NOT NULL,
  quantidade numeric NOT NULL CHECK (quantidade > 0),
  pego integer NOT NULL DEFAULT 0 CHECK (pego IN (0, 1)),
  custo_centavos bigint CHECK (custo_centavos BETWEEN 1 AND 999999999999),
  arquivado_em text,
  versao integer NOT NULL DEFAULT 1 CHECK (versao > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS lista_compras_ativo_idx
  ON lista_compras_itens (loja_id, produto_chave) WHERE arquivado_em IS NULL;
CREATE INDEX IF NOT EXISTS lista_compras_historico_idx
  ON lista_compras_itens (loja_id, produto_chave, arquivado_em DESC);

ALTER TABLE public."lista_compras_itens" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lista_compras_itens FROM PUBLIC;
DO $$
DECLARE papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', 'lista_compras_itens', papel);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE tinha_create boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nosso_mercadinho_api') THEN
    tinha_create := has_schema_privilege('nosso_mercadinho_api', 'public', 'CREATE');
    IF NOT tinha_create THEN GRANT CREATE ON SCHEMA public TO nosso_mercadinho_api; END IF;
    ALTER TABLE public.lista_compras_itens OWNER TO nosso_mercadinho_api;
    IF NOT tinha_create THEN REVOKE CREATE ON SCHEMA public FROM nosso_mercadinho_api; END IF;
  END IF;
END $$;

COMMIT;
