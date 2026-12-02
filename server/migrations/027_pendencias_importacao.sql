-- Pendências da importação de pré-fichas (tela "Pendências da importação", só administrador):
--   quarentena = linha da planilha que NÃO foi importada (guarda a linha original para corrigir e importar depois);
--   conferir   = ficha importada, mas com algo para a equipe conferir (nome curto, possível duplicata, CPF inválido...).
-- Desfazer o lote apaga as pendências dele.
create table importacao_pendencias (
  id            bigint generated always as identity primary key,
  lote          text not null references importacoes (lote) on delete cascade,
  tipo          text not null check (tipo in ('quarentena', 'conferir')),
  linha         integer,
  motivo        text not null check (char_length(motivo) <= 2000),
  valores       jsonb,
  pre_ficha_id  bigint references pre_fichas (id) on delete set null,
  situacao      text not null default 'pendente' check (situacao in ('pendente', 'importada', 'descartada', 'conferida')),
  observacao    text check (char_length(observacao) <= 500),
  resolvido_por bigint references usuarios (id) on delete set null,
  resolvido_em  timestamptz,
  criado_em     timestamptz not null default now()
);
create index importacao_pendencias_idx on importacao_pendencias (situacao, tipo, lote);
