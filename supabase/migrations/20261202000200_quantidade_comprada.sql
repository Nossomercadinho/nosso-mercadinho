BEGIN;

ALTER TABLE public.lista_compras_itens
  ADD COLUMN IF NOT EXISTS quantidade_comprada numeric
  CHECK (quantidade_comprada BETWEEN 0.001 AND 999999);

COMMIT;
