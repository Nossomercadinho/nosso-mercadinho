BEGIN;
CREATE TABLE IF NOT EXISTS public."pdv_cancelamento_autorizacao" (
  loja_id bigint PRIMARY KEY REFERENCES public.lojas(id) DEFERRABLE INITIALLY DEFERRED,
  senha_hash text NOT NULL,
  tentativas integer NOT NULL DEFAULT 0 CHECK(tentativas >= 0),
  bloqueado_ate text,
  atualizado_em text NOT NULL
);
ALTER TABLE public."pdv_cancelamento_autorizacao" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pdv_cancelamento_autorizacao FROM PUBLIC;
DO $$
DECLARE papel text; tinha_create boolean;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','pdv_cancelamento_autorizacao',papel);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='nosso_mercadinho_api') THEN
    tinha_create := has_schema_privilege('nosso_mercadinho_api', 'public', 'CREATE');
    IF NOT tinha_create THEN GRANT CREATE ON SCHEMA public TO nosso_mercadinho_api; END IF;
    ALTER TABLE public.pdv_cancelamento_autorizacao OWNER TO nosso_mercadinho_api;
    IF NOT tinha_create THEN REVOKE CREATE ON SCHEMA public FROM nosso_mercadinho_api; END IF;
  END IF;
END $$;
COMMIT;
