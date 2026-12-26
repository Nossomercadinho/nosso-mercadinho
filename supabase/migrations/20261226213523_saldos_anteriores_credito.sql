-- A dívida histórica é uma conta a receber, não uma venda fictícia.
ALTER TABLE public.clientes
  ADD COLUMN credito_bloqueado integer NOT NULL DEFAULT 0 CHECK (credito_bloqueado IN (0,1)),
  ADD COLUMN limite_apos_quitacao numeric CHECK (limite_apos_quitacao >= 0);
ALTER TABLE public.contas_receber
  ALTER COLUMN venda_id DROP NOT NULL,
  ADD COLUMN loja_id bigint REFERENCES public.lojas(id) DEFERRABLE INITIALLY DEFERRED,
  ADD COLUMN origem text,
  ADD CONSTRAINT contas_receber_origem CHECK (
    (venda_id IS NOT NULL AND origem IS NULL AND loja_id IS NULL) OR
    (venda_id IS NULL AND origem IS NOT NULL AND loja_id IS NOT NULL)
  );
ALTER TABLE public.contas_receber_recebimentos ALTER COLUMN venda_id DROP NOT NULL;
CREATE UNIQUE INDEX idx_contas_receber_saldo_anterior ON public.contas_receber(cliente_id,loja_id,origem) WHERE venda_id IS NULL;
