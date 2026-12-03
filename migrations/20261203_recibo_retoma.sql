ALTER TABLE public.avaliacoes
  ADD COLUMN chave_pedido uuid UNIQUE,
  ADD COLUMN notificado boolean NOT NULL DEFAULT false;
