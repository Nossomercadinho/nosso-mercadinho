BEGIN;

CREATE TABLE IF NOT EXISTS public."financeiro_anexos" (
  lancamento_id bigint NOT NULL REFERENCES public.financeiro_lancamentos(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  tipo text NOT NULL CHECK (tipo IN ('BOLETO', 'NOTA_FISCAL')),
  nome text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('application/pdf','image/jpeg','image/png','image/webp')),
  tamanho integer NOT NULL CHECK (tamanho BETWEEN 1 AND 3145728),
  conteudo_base64 text NOT NULL CHECK (length(conteudo_base64) <= 4194304),
  usuario_id bigint REFERENCES public.usuarios(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  atualizado_em text NOT NULL,
  PRIMARY KEY (lancamento_id, tipo)
);

ALTER TABLE public."financeiro_anexos" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.financeiro_anexos FROM PUBLIC;
DO $$
DECLARE papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', 'financeiro_anexos', papel);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE tinha_create boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nosso_mercadinho_api') THEN
    tinha_create := has_schema_privilege('nosso_mercadinho_api', 'public', 'CREATE');
    IF NOT tinha_create THEN GRANT CREATE ON SCHEMA public TO nosso_mercadinho_api; END IF;
    ALTER TABLE public.financeiro_anexos OWNER TO nosso_mercadinho_api;
    IF NOT tinha_create THEN REVOKE CREATE ON SCHEMA public FROM nosso_mercadinho_api; END IF;
  END IF;
END $$;

COMMIT;
