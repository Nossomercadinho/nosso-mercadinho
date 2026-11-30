BEGIN;

CREATE TABLE IF NOT EXISTS public."custos_implantacao" (
  id text PRIMARY KEY NOT NULL,
  unidade text NOT NULL CHECK (unidade IN ('Maison', 'Saveiros', 'Golf Ville', 'Santa Paula')),
  categoria text NOT NULL,
  data text NOT NULL,
  descricao text NOT NULL,
  fornecedor text NOT NULL,
  valor_centavos bigint NOT NULL CHECK (valor_centavos BETWEEN 1 AND 999999999999),
  atualizado_por bigint NOT NULL REFERENCES public.usuarios(id) DEFERRABLE INITIALLY DEFERRED,
  versao integer NOT NULL CHECK (versao > 0)
);

ALTER TABLE public."custos_implantacao" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.custos_implantacao FROM PUBLIC;
DO $$
DECLARE papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', 'custos_implantacao', papel);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE tinha_create boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nosso_mercadinho_api') THEN
    tinha_create := has_schema_privilege('nosso_mercadinho_api', 'public', 'CREATE');
    IF NOT tinha_create THEN GRANT CREATE ON SCHEMA public TO nosso_mercadinho_api; END IF;
    ALTER TABLE public.custos_implantacao OWNER TO nosso_mercadinho_api;
    IF NOT tinha_create THEN REVOKE CREATE ON SCHEMA public FROM nosso_mercadinho_api; END IF;
  END IF;
END $$;

COMMIT;
